import { DASHBOARD_WIDGETS, normaliseDashboardLayouts, type DashboardLayouts, type DashboardPage } from '@qc/shared/kpi'

function nameOf(value: unknown) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 48 ||
      /^(general|by factory|factory|details|comparisons|inspectors)$/i.test(value.trim())) throw Error('Choose a unique tab name of up to 48 characters.')
  return value.trim()
}

/** Resolve a whole proposal against a copy. Reject the batch on any unknown target. */
export function dashboardChanges(base: DashboardLayouts, json: string) {
  const actions = JSON.parse(json)
  if (!Array.isArray(actions) || !actions.length || actions.length > 60) throw Error('Expected 1–60 dashboard changes.')
  const layouts = normaliseDashboardLayouts(base)
  const tabs = layouts.tabs ??= []
  const summary: string[] = []
  const find = (name: string) => tabs.find(t => t.name.toLowerCase() === name.toLowerCase())
  for (const change of actions) {
    if (!change || typeof change !== 'object') throw Error('Invalid dashboard change.')
    const { action, id, page, title, hint, w, h } = change
    const name = change.tab === undefined ? undefined : nameOf(change.tab)
    const tab = name ? find(name) : undefined
    const only = (...fields: string[]) => {
      if (Object.keys(change).some(k => !['action', 'tab', ...fields].includes(k))) throw Error('Unexpected dashboard field.')
    }
    if (action === 'create') {
      only('page')
      if (!name || tab || tabs.length >= 12 || !['general', 'details'].includes(page)) throw Error('Cannot create this tab. Check the name, page and 12-tab limit.')
      tabs.push({ name, page, items: [] })
      summary.push(`Create “${name}” (${page})`)
      continue
    }
    if (name && !tab) throw Error(`Tab “${name}” was not found.`)
    if (action === 'delete' && tab) {
      only()
      tabs.splice(tabs.indexOf(tab), 1)
      summary.push(`Delete tab “${tab.name}” and its ${tab.items.length} chart placements`)
      continue
    }
    if (action === 'rename' && tab) {
      only('name')
      const next = nameOf(change.name)
      if (find(next) && find(next) !== tab) throw Error('Tab name already used.')
      summary.push(`Rename “${tab.name}” to “${next}”`)
      tab.name = next
      continue
    }
    const source = (Object.keys(DASHBOARD_WIDGETS) as DashboardPage[]).find(p => DASHBOARD_WIDGETS[p].some(i => i.id === id))
    if (!source || (tab && source !== tab.page)) throw Error('Unknown chart or wrong page for this tab.')
    const spec = DASHBOARD_WIDGETS[source].find(i => i.id === id)!
    const items = tab?.items ?? layouts[source]
    let item = items.find(i => i.i === id)
    const target = `${tab?.name ?? source} · ${item?.title || spec.title} (${id})`
    if (action === 'remove' && item && !item.hidden) {
      only('id')
      if (tab) items.splice(items.indexOf(item), 1)
      else item.hidden = true
      summary.push('Remove ' + target)
      continue
    }
    only('id', 'title', 'hint', 'w', 'h')
    if (action === 'add') {
      if (!item) {
        item = { i: id, x: 0, y: Math.max(0, ...items.map(i => i.y + i.h)), w: spec.w, h: spec.h }
        items.push(item)
      } else if (item.hidden) delete item.hidden
      else throw Error(target + ' is already visible.')
    } else if (action !== 'edit' || !item || item.hidden) throw Error('Invalid action or missing chart.')
    const edits: string[] = []
    for (const [key, value, limit] of [['title', title, 80], ['hint', hint, 300]] as const) {
      if (value === undefined) continue
      if (typeof value !== 'string' || value.length > limit) throw Error('Invalid chart label.')
      item[key] = value.trim()
      edits.push(key + ' → ' + (item[key] || 'default'))
    }
    for (const [key, value, limit] of [['w', w, 12], ['h', h, 80]] as const) {
      if (value === undefined) continue
      if (!Number.isInteger(value) || value < 1 || value > limit) throw Error('Invalid chart dimensions.')
      item[key] = value
      edits.push((key === 'w' ? 'width' : 'height') + ' → ' + value)
    }
    item.x = Math.min(item.x, 12 - item.w)
    if (action === 'edit' && !edits.length) throw Error('No chart edits supplied.')
    summary.push([action === 'edit' ? 'Edit ' + target : 'Add ' + target, ...edits].join(' · '))
  }
  if (tabs.some(t => !t.items.length)) throw Error('Each tab needs a chart. Add one or delete the tab.')
  return { layouts: normaliseDashboardLayouts(layouts), summary }
}
