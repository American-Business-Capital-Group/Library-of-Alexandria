// Publication holds apply to the exact PDF only. The source catalog and
// publisher link stay available. Record any clearance before lifting a hold.
const held = new Set([
  // DOAB 38099, verify third-party screenshots in Figure 3.1.
  '51843ed87bfe27f35269732931245540d719832594d2d5944becc0f097f8e5e1',
  // DOAB 33076, verify image permissions for Figures 4.1 and 4.2.
  'c509151e62d5a7a3f4fd0a291943eb504b80ff3662cdde88bd99c365b554f73e'
])
export function onHold(sha256:string){return held.has(sha256)}
export function heldDigests(){return Array.from(held)}
