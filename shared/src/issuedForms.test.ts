import { expect, it } from 'vitest'
import { cellText } from './formPages'
import { numbersIn } from './issuedForms'

it('a figure is the same however it is written', () => {
  expect(numbersIn('45 pcs, ٤٥ قطعة, 45.0')).toEqual(['45', '45', '45'])
  expect(numbersIn('4,50 and ٤٫٥')).toEqual(['4.5', '4.5'])
  expect(numbersIn('no figure')).toEqual([])
})

it('a cell’s value is without the form’s own words, and whole though it is cut', () => {
  expect(cellText({ r: 0, c: 0, v: 'Remarks : dent', lead: 'Remarks : ' })).toBe('dent')
  expect(cellText({ r: 0, c: 0, v: 'Rem…', cut: 'Remarks : a long one', lead: 'Remarks : ' })).toBe('a long one')
  expect(cellText({ r: 0, c: 0, v: 0 })).toBe('0')
  expect(cellText({ r: 0, c: 0 })).toBe('')
})
