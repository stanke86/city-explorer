// Hand-picked places for riddles and photo tasks. A place is used only if a
// map feature with exactly this name exists, so a renamed OSM feature never
// breaks the game; it just drops out.
export const PLACES = [
  { n: 'Vojnomedicinska akademija', short: 'VMA', riddle: 'The country\'s biggest military hospital. Everyone just calls it by three letters.' },
  { n: 'Pijaca Banjica', riddle: 'Peppers, cheese and kajmak in the open air. Where does the neighbourhood buy its vegetables?' },
  { n: 'TC Banjica', riddle: 'The shopping centre that shares its name with the whole quarter.' },
  { n: 'OŠ „Bora Stanković”', riddle: 'A primary school named after the writer of "Nečista krv".' },
  { n: 'Spomenik oslobodiocima Banjice', riddle: 'A monument to the soldiers who freed Banjica.' },
  { n: 'Banjičko groblje', riddle: 'Quiet rows of stone and cypress. The neighbourhood\'s own cemetery.' },
  { n: 'Sportski centar Voždovac', short: 'USC Voždovac', riddle: 'Pools, courts and a gym: the big sports centre between Banjica and the forest.' },
  { n: 'Usek Banjica', riddle: 'People lived here thousands of years before Belgrade had a name. Find the archaeological site.' },
  { n: 'Mesna zajednica Banjica', riddle: 'The local community office, where the neighbourhood sorts out its paperwork.' },
  { n: 'Zdravstvena stanica Banjica', riddle: 'Caught a cold? The local health station is where you start.' },
  { n: 'Školska ambulanta Banjica', riddle: 'The clinic just for schoolchildren.' },
  { n: 'Fontana „Damari”', riddle: 'A fountain with a name that sounds like a heartbeat.' },
  { n: 'Bista dr Vladana Đorđevića', riddle: 'The bust of the doctor who founded the Serbian Medical Society, standing near the big hospital.' },
  { n: 'Banjički vis', riddle: 'The hill that gave the air base next door its name. Head for the high ground.' },
  { n: 'Institut za ortopedsko-hirurške bolesti „Banjica”', short: 'Ortopedija Banjica', riddle: 'Broken bones? This institute, named after the neighbourhood, puts them back together.' },
  { n: 'Kuća veverica', riddle: 'A kindergarten named after a squirrel\'s house.' },
  { n: 'Vrtić Puž', riddle: 'A kindergarten named after the slowest animal in the garden.' },
  { n: '11148 Beograd 60', short: 'Banjica post office', riddle: 'Letters and parcels: find the post office near TC Banjica.' },
  { n: 'Univerzitet Singidunum', riddle: 'A university named after the old Roman name for Belgrade.' },
  { n: 'Centralno groblje', riddle: 'A big cemetery up near Braće Jerković, with a name that makes it sound like it is right in the middle of town.' },
  { n: 'Sterling', riddle: 'A hotel named after the British pound.' },
  { n: 'Kraljeva bašta', riddle: 'A restaurant whose name means "the King\'s garden".' },
];

// "Find any …" tasks: reach any feature of that kind.
export const KINDS = [
  { c: 'amenity=pharmacy', label: 'a pharmacy' },
  { c: 'amenity=cafe', label: 'a café' },
  { c: 'amenity=kindergarten', label: 'a kindergarten' },
  { c: 'amenity=bank', label: 'a bank' },
  { c: 'amenity=post_office', label: 'a post office' },
  { c: 'amenity=school', label: 'a school' },
  { c: 'shop=bakery', label: 'a bakery' },
  { c: 'amenity=restaurant', label: 'a restaurant' },
  { c: 'shop=supermarket', label: 'a supermarket' },
];

// The play area: the screenshot Milos shared, from Dedinje to Jajinci (metres, map frame).
export const AREA = { minX: -1100, maxX: 2970, minZ: -1710, maxZ: 2660 };
