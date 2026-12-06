// Starter data for a new database: categories in Prisma's walking order, the two tabs, the stores,
// and a word list that maps common Finnish grocery words to a category.
import { normalizeText } from './logic.js';

// Used ONCE, by the migration that creates the tables (src/db.js). After that, everything is edited
// in the app (admin page, or by moving an item to another category on the list).

/** Category name → words. The order of this object is the Prisma walking order. */
export const SEED_CATEGORIES = {
  'Kukat': 'kukat kukka kukkakimppu kimppu tulppaani tulppaanit ruusu ruusut orkidea ruukkukasvi leikkokukat amaryllis hyasintti joulutähti krysanteemi',
  'Kodintarvikkeet': 'kynttilä kynttilät tuikut lamppu polttimo paristo paristot folio foliot alumiinifolio leivinpaperi kelmu tuorekelmu pakastepussi pakastepussit tulitikut sytytin tiskiharja tiskisieni sieniliina hammastikut servetit lautasliinat kertakäyttöastiat muovipussi pillit minigrip säilytysrasia grillihiili hiilet',
  'Sipsit & popcorn': 'sipsit sipsi perunalastut popcorn popcornit nachot tortillasipsit juustonaksut naksut pähkinät maapähkinät cashew cashewpähkinät suolapähkinät karkki karkit irtokarkit suklaa suklaalevy keksit keksi',
  'Virvoitusjuomat': 'limsa limu limut kokis cola coca-cola pepsi jaffa sprite fanta kivennäisvesi vichy vesi mehu mehut täysmehu appelsiinimehu omenamehu energiajuoma olut oluet siideri lonkero pillimehu pillimehut smoothie',
  'Kahvit & teet': 'kahvi kahvit suodatinkahvi papukahvi pikakahvi espresso kahvisuodatin suodatinpussit tee teet vihreä\u00a0tee kaakao kahvikapselit kapselit',
  'Kananmunat': 'kananmunat kananmuna munat muna munia kananmunia',
  'Juustot': 'juusto juustot brie bri camembert emmental edam gouda oltermanni koskenlaskija sulatejuusto tuorejuusto philadelphia mozzarella parmesaani parmesan cheddar feta salaattijuusto halloumi grillijuusto leipäjuusto mascarpone raejuusto ricotta juustoraaste raaste aura aurajuusto homejuusto vuohenjuusto',
  'Leivät': 'leipä leivät ruisleipä ruispala ruispalat reissumies paahtoleipä patonki sämpylä sämpylät ciabatta hapankorppu näkkileipä tortilla tortillat pitaleipä hampurilaissämpylä croissant pulla korvapuusti karjalanpiirakka karjalanpiirakat leivonnaiset rieska limppu kaurapala',
  'Rahkat': 'rahka rahkat maitorahka vaniljarahka proteiinirahka skyr kvarg',
  'Maidot': 'maito maidot kevytmaito rasvaton täysmaito kaurajuoma kauramaito soijajuoma piimä kefiiri maitojuoma mantelijuoma',
  'Jogurtit': 'jogurtti jogurtit viili vanukas vanukkaat välipalajuoma',
  'Kermat': 'kerma kermat kuohukerma vispikerma ruokakerma kevytkerma ranskankerma smetana kermaviili kaurakerma vaahtokerma',
  'Voit & levitteet': 'voi levite levitteet margariini oivariini flora keiju becel voilevite',
  'Leikkeleet': 'leikkele leikkeleet kinkku kinkkuleike salami kalkkunaleike palvikinkku pariisi pasteija maksapasteija meetvursti lauantaimakkara',
  'Liha': 'liha jauheliha naudanjauheliha sikanauta broileri kana kananrinta broilerinfilee fileesuikale suikaleet kanansiivet pihvi sisäfilee possu porsas kassler kyljys makkara nakit nakki grillimakkara lenkkimakkara pekoni chorizo kebab lihapullat jauhelihapihvit broilerinkoivet kalkkuna',
  'Kala': 'kala lohi lohifilee kirjolohi savulohi graavilohi tonnikala katkarapu katkaravut silakka silli muikku seiti turska ahven mäti surimi',
  'Pastat': 'pasta pastat makaroni spagetti spaghetti penne fusilli lasagne lasagnelevyt tagliatelle nuudelit nuudeli gnocchi tortellini ravioli pastakastike',
  'Riisit': 'riisi riisit jasmiiniriisi basmatiriisi puuroriisi risottoriisi kuskus bulgur kvinoa ohraryyni',
  'Puurot': 'puuro kaurahiutaleet hiutaleet puurohiutaleet mysli granola murot muro aamiaismurot cornflakes kaurapuuro mannasuurimot mannaryynit ruishiutaleet pikapuuro',
  'Mausteet': 'mauste mausteet suola merisuola pippuri mustapippuri paprikajauhe kaneli curry oregano basilika timjami chili valkosipulijauhe liemikuutio liemikuutiot fondi ketsuppi sinappi majoneesi soija soijakastike öljy oliiviöljy rypsiöljy etikka tomaattimurska tomaattipyree tacokastike tacomauste salsa pesto kookosmaito hunaja',
  'Jauhot': 'jauhot vehnäjauhot ruisjauhot grahamjauhot sokeri fariinisokeri tomusokeri hiiva kuivahiiva leivinjauhe ruokasooda vaniljasokeri maizena perunajauhot kaakaojauhe korppujauhot siirappi leivontasuklaa rusinat',
  'Valmisruuat': 'valmisruoka valmisruuat pinaattiletut pinaattilettu letut nakkimuusi makaronilaatikko maksalaatikko kaalilaatikko lihakeitto keitto hernekeitto pizza kaalikääryleet lihapiirakka',
  'Hedelmäsoseet': 'hedelmäsose hedelmäsoseet sose omenasose välipalasose',
  'Lapsen ruuat': 'lastenruoka lastenruuat vauvanruoka äidinmaidonkorvike korvike vauvanpuuro lastenpuuro purkkiruoka',
  'Talous- ja vessapaperit': 'talouspaperi vessapaperi wc-paperi nenäliinat käsipyyhe paperipyyhe',
  'Pesuaineet': 'pesuaine pyykinpesuaine pesuneste astianpesuaine tiskiaine konetiskiaine tiskikonetabletit huuhtelukirkaste huuhteluaine yleispuhdistusaine wc-puhdistusaine',
  'Hygienia': 'shampoo hoitoaine saippua käsisaippua suihkusaippua suihkugeeli hammastahna hammasharja deodorantti deo partahöylä partaterät vanupuikot vanulaput siteet tamponit pikkuhousunsuojat rasvavoide aurinkorasva laastari',
  'Vaipat': 'vaipat vaippa housuvaipat uimavaipat kosteuspyyhkeet pyllypyyhkeet',
  'Hedelmät': 'hedelmä hedelmät omena omenat banaani banaanit appelsiini appelsiinit mandariini mandariinit klementiini klementiinit päärynä päärynät viinirypäleet rypäleet mansikka mansikat mustikka mustikat vadelma vadelmat sitruuna sitruunat lime ananas meloni vesimeloni kiivi mango avokado avokadot persikka nektariini luumu marjat taatelit',
  'Vihannekset': 'vihannes vihannekset kurkku kurkut tomaatti tomaatit kirsikkatomaatit paprika paprikat salaatti jäävuorisalaatti rucola pinaatti parsakaali kukkakaali kesäkurpitsa munakoiso sienet herkkusienet kantarellit purjo kevätsipuli tilli persilja korianteri yrtit maissi parsa kaali keräkaali kiinankaali retiisi salaattisekoitus idut',
  'Juurekset': 'juurekset peruna perunat porkkana porkkanat sipuli sipulit punasipuli valkosipuli punajuuri punajuuret lanttu nauris palsternakka inkivääri bataatti selleri juuriselleri',
  'Jäätelöt': 'jäätelö jäätelöt tuutti jäätelöpuikko mehujää sorbetti',
  'Pakasteet': 'pakaste pakasteet pakastepizza ranskalaiset ranskanperunat pakastemarjat pakastevihannekset herneet hernemaissipaprika wokkivihannekset kalapuikot pakastepinaatti jääpalat',
  'Roskapussit': 'roskapussi roskapussit jätesäkki jätesäkit biojätepussi biojätepussit',
};

export const SEED_STORES = ['Prisma', 'S-market'];

/** Tabs: name and whether the list is sorted by store. */
export const SEED_LISTS = [
  { name: 'Groceries', sorted: 1 },
  { name: 'Apteekki', sorted: 0 },
];

/** [word, category name] pairs. A non-breaking space in the lists above joins multi-word keywords. */
export function seedKeywords() {
  const out = [];
  for (const [cat, words] of Object.entries(SEED_CATEGORIES)) {
    for (const w of words.split(' ')) if (w) out.push([normalizeText(w.replace(/\u00a0/g, ' ')), cat]);
  }
  return out;
}

/** Fills the empty tables. Called from the migration in db.js. */
export function seedData(db) {
  const insCat = db.prepare('INSERT INTO categories (name) VALUES (?)');
  const catIds = new Map();
  for (const name of Object.keys(SEED_CATEGORIES)) catIds.set(name, Number(insCat.run(name).lastInsertRowid));

  const insStore = db.prepare('INSERT INTO stores (name, position) VALUES (?, ?)');
  const insOrder = db.prepare('INSERT INTO store_order (store_id, category_id, position) VALUES (?, ?, ?)');
  const storeIds = SEED_STORES.map((name, i) => {
    const id = Number(insStore.run(name, i).lastInsertRowid);
    [...catIds.values()].forEach((cid, pos) => insOrder.run(id, cid, pos)); // S-market starts as a copy of Prisma
    return id;
  });

  const insList = db.prepare('INSERT INTO lists (name, position, sorted, store_id) VALUES (?, ?, ?, ?)');
  SEED_LISTS.forEach((l, i) => insList.run(l.name, i, l.sorted, l.sorted ? storeIds[0] : null));

  const insKw = db.prepare('INSERT OR REPLACE INTO keywords (word, category_id) VALUES (?, ?)');
  for (const [word, cat] of seedKeywords()) insKw.run(word, catIds.get(cat));
}
