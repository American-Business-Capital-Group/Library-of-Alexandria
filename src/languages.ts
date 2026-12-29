// Two-letter identifiers are shared with the shelf and OpenAlex. Open Library
// and Europe PMC also use the bibliographic three-letter forms.
const entries: Record<string, [string, string]> = {
  aa: ['Afar','aar'], af: ['Afrikaans','afr'], am: ['Amharic','amh'], ar: ['Arabic','ara'],
  az: ['Azerbaijani','aze'], be: ['Belarusian','bel'], bg: ['Bulgarian','bul'], bo: ['Tibetan','tib'],
  bs: ['Bosnian','bos'], ca: ['Catalan','cat'], ce: ['Chechen','che'], cs: ['Czech','cze'],
  cy: ['Welsh','wel'], da: ['Danish','dan'], de: ['German','ger'], el: ['Greek','gre'],
  en: ['English','eng'], es: ['Spanish','spa'], et: ['Estonian','est'], eu: ['Basque','baq'],
  fa: ['Persian','per'], fi: ['Finnish','fin'], fr: ['French','fre'], gl: ['Galician','glg'],
  gn: ['Guarani','grn'], ha: ['Hausa','hau'], he: ['Hebrew','heb'], hi: ['Hindi','hin'],
  hr: ['Croatian','hrv'], hu: ['Hungarian','hun'], hy: ['Armenian','arm'], id: ['Indonesian','ind'],
  is: ['Icelandic','ice'], it: ['Italian','ita'], ja: ['Japanese','jpn'], jv: ['Javanese','jav'],
  ko: ['Korean','kor'], ku: ['Kurdish','kur'], la: ['Latin','lat'], lb: ['Luxembourgish','ltz'],
  lt: ['Lithuanian','lit'], mk: ['Macedonian','mac'], mn: ['Mongolian','mon'], nb: ['Norwegian Bokmål','nob'],
  nl: ['Dutch','dut'], nn: ['Norwegian Nynorsk','nno'], no: ['Norwegian','nor'], oc: ['Occitan','oci'],
  pl: ['Polish','pol'], pt: ['Portuguese','por'], rm: ['Romansh','roh'], ro: ['Romanian','rum'],
  ru: ['Russian','rus'], rw: ['Kinyarwanda','kin'], sa: ['Sanskrit','san'], sk: ['Slovak','slo'],
  sl: ['Slovenian','slv'], sq: ['Albanian','alb'], sr: ['Serbian','srp'], sv: ['Swedish','swe'],
  sw: ['Swahili','swa'], ta: ['Tamil','tam'], tr: ['Turkish','tur'], uk: ['Ukrainian','ukr'],
  yi: ['Yiddish','yid'], zh: ['Chinese','chi'],
}

export const languageNames = Object.fromEntries(Object.entries(entries).map(([code,[name]])=>[code,name]))
export const languages = Object.fromEntries(Object.entries(entries).map(([code,[,iso]])=>[code,iso]))
export const shortCodes = new Map(Object.entries({
  bod:'bo',ces:'cs',cym:'cy',deu:'de',ell:'el',eus:'eu',fas:'fa',fra:'fr',hye:'hy',
  isl:'is',mkd:'mk',nld:'nl',ron:'ro',slk:'sk',sqi:'sq',zho:'zh',
}))
for (const [code, iso] of Object.entries(languages)) shortCodes.set(iso,code)
