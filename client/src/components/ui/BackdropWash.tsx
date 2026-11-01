import { BackdropDots } from './BackdropDots'

// The backdrop's moving colours, in LinkMisr's identity: four soft blobs — the
// logo's royal blue, a light blue, the deep navy and the logo's red — that drift,
// swell and fade in turn (.wash in index.css: CSS alone). `page` pins a softer
// set to the screen behind every page; without it the set fills the nearest
// .backdrop-wash panel (the assistant's conversation). Both carry the dot field
// that answers the mouse (BackdropDots): the page's over the whole window, the
// panel's over the panel.
export function BackdropWash({ page = false }: { page?: boolean }) {
  return (
    <div className={page ? 'wash wash-page print:hidden' : 'wash print:hidden'} aria-hidden>
      <span />
      <span />
      <span />
      <span />
      <BackdropDots page={page} />
    </div>
  )
}
