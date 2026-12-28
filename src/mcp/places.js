/** US states, which forms write in full, shortened, or both. */
const STATES = 'Alabama AL,Alaska AK,Arizona AZ,Arkansas AR,California CA,Colorado CO,Connecticut CT,Delaware DE,District of Columbia DC,Florida FL,Georgia GA,Hawaii HI,Idaho ID,Illinois IL,Indiana IN,Iowa IA,Kansas KS,Kentucky KY,Louisiana LA,Maine ME,Maryland MD,Massachusetts MA,Michigan MI,Minnesota MN,Mississippi MS,Missouri MO,Montana MT,Nebraska NE,Nevada NV,New Hampshire NH,New Jersey NJ,New Mexico NM,New York NY,North Carolina NC,North Dakota ND,Ohio OH,Oklahoma OK,Oregon OR,Pennsylvania PA,Rhode Island RI,South Carolina SC,South Dakota SD,Tennessee TN,Texas TX,Utah UT,Vermont VT,Virginia VA,Washington WA,West Virginia WV,Wisconsin WI,Wyoming WY'
  .toLowerCase().split(',').map((state) => [state.slice(0, -3), state.slice(-2)]);

/** Every way to write a state, in plain words. Somewhere that isn't a US state has only its own name. @param {string | undefined} state */
export function stateNames(state) {
  const name = (state ?? '').toLowerCase().replace(/[^a-z]+/g, ' ').trim();
  return STATES.find((names) => names.includes(name)) ?? (name ? [name] : []);
}
