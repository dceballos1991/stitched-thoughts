export type IncomingStitch = {
  form: "story" | "poem" | "lyric" | "fragment";
  text: string;
  /** BCP-47 primary subtag when the stitch is not in English; absent means English */
  lang?: string;
};

export type Opening = {
  form: "story" | "poem" | "lyric" | "fragment";
  title: string | null;
  text: string;
  /** opener-set tags (round 3), normalised; the thread keeps them for good */
  tags?: string[];
  /** BCP-47 primary subtag when the opening is not in English; otherwise detected */
  lang?: string;
};

export const INCOMING: IncomingStitch[] = [
  { form: "story", text: "Three weeks later, a neighbour who’d said nothing through all of it knocked with a casserole and news from the street. The thing everyone had been circling finally had a name, and naming it made the whole room move again." },
  { form: "story", text: "Until that moment I’d only been watching from the doorway, hired hands folded, learning the room by heart. Then someone handed me the thing that mattered, and I understood the scene had been waiting for a witness all along." },
  { form: "story", text: "Nobody laughed, which was worse than laughter. The kettle boiled, the clock did its small official ticking, and into the silence came the creak of the floorboard that had betrayed everyone all week, right on cue, unhelped." },
  { form: "story", text: "What stayed with me wasn’t the argument but the object left behind on the table afterwards: still warm, still useless, still somehow accused. I picked it up a week later and found my hands already knew what to do with it." },
  { form: "story", text: "So I did the smallest brave thing available, which was to stay. I made tea for people who’d stopped expecting tea, set out chairs, and let the conversation happen at the speed of cooling cups." },
  { form: "story", text: "By night the same place belonged to different rules. Lamps came on in sequence, like small moons being clocked in, and whoever arrived next would find the story changed hands without anyone signing for it." },
  { form: "story", text: "The message, when it came, wasn’t the one rehearsed for. It was shorter, kinder, and entirely practical about Tuesday. I read it standing up in the hall, coat half on, while the house quietly rearranged itself around the news." },
  { form: "story", text: "A child asked the question nobody had dared to phrase, simply, at the table, with food on their chin. The adults performed surprise. The child, unimpressed, asked it again, slower, granting us the chance to be honest this time." },
  { form: "story", text: "Then the weather intervened, rudely, the way weather does in stories that have run out of polite options. Rain found every unfinished sentence in the room, and we all had to move, gather things, and start again under cover." },
  { form: "story", text: "Years later I’d tell it differently, softer at the edges, as if the hard part had been weather rather than choice. But that night, first telling, nobody softened anything. We said it plain, and the plainness held us up." },
  { form: "poem", text: "Then rain came into the poem sideways,\nnot as symbol, as interruption, drumming the sill.\nWe moved the chairs. We moved the argument\nundercover, where it dried into something smaller." },
  { form: "poem", text: "From the doorway I’d only watched\nthe light do its work on your hands.\nNow someone hands me the cup, the pen, the door.\nWitness is work too. I clock in." },
  { form: "poem", text: "Item: the thing kept in a drawer, unopened,\nbeside batteries, beside string, beside other promises.\nItem: the name we say only to the kettle.\nItem: morning, arriving anyway, with its bill." },
  { form: "poem", text: "Weeks later the room looks innocent.\nPaint dries. A plant forgives. Only\nthe floorboard remembers, and it’s tactful,\ncreaking just once, for the record, softly." },
  { form: "poem", text: "Meanwhile, elsewhere, a train gathers its passengers,\na ferry practices leaving. The world continues\nin parallel, indifferent and kind by turns.\nOur scene, smaller now, fits in a pocket." },
  { form: "poem", text: "Everyone expected the grand gesture. Instead:\nsoup, ladder, dry socks, a chair dragged\ninto the light. Grace, it turns out,\nkeeps a toolbox and knows the stairs." },
  { form: "poem", text: "At night the house votes with its noises.\nPipes argue. Pigeons reorganise the roof.\nSomewhere a tap drips the seconds out,\nand we’re all still awake, keeping score." },
  { form: "poem", text: "The letter was shorter than the silence.\nThree lines and a practical question about Tuesday.\nWe read it standing, coats half on,\nwhile the hall light made saints of us briefly." },
  { form: "poem", text: "What nobody said sat down at the table\nand ate nothing, politely, through every course.\nWe set a place for it anyway.\nThat, more than hunger, was the family meal." },
  { form: "poem", text: "So leave one line unrhymed, one door unlatched.\nThe next voice is already warming its hands.\nIt’ll bring its own weather and its own chair,\nand the poem, relieved, will make room again." },
  { form: "lyric", text: "Sing it again from the doorway,\nwhere the coats hang and the kettle hums.\nThe verse we got wrong in winter\ncomes back dressed for spring. Sing it again." },
  { form: "lyric", text: "By morning the song had changed its shirt,\nsame tune, different tiredness.\nWe carried it downstairs like a plant,\nset it in the light, and let it argue with the radio." },
  { form: "lyric", text: "You kept time with a spoon on the good cups,\nbrave as a drummer in a kitchen band.\nEvery chorus needs a witness with crockery.\nWe were the band. We were the whole parade." },
  { form: "lyric", text: "Hum low now, the night is doing its rounds,\nlift by lift, stair by stair, lamp by lamp.\nThe building sleeps with its shoes off.\nWe keep the beat for the morning people." },
  { form: "lyric", text: "The phone lit up mid-verse and nobody stopped singing.\nSome verses are for the person not yet arrived.\nWe left the chorus open like a door,\nand the hallway filled with somebody’s name." },
  { form: "lyric", text: "Rain took the roof apart politely,\nnote by note, until we were dancing\nin the kitchen shallows of the chorus.\nWet socks, dry jokes. The song floated anyway." },
  { form: "lyric", text: "There’s an empty place in the second verse,\na chair kept warm by the music.\nWe sing around it carefully, the way\ntraffic learns a roundabout. It stays in the song." },
  { form: "lyric", text: "Turn it now, to the key where the light lives.\nHands up. Hearts unbuttoned. The table\nbecomes a stage, the spoons become bells.\nThis was never a lament. This was a rehearsal." },
  { form: "lyric", text: "Counting the good things to the tune we stole:\none chair, two cups, three sentences forgiven.\nCounting is a kind of singing when the words\nrun out. Count again. Louder. The walls need practice." },
  { form: "lyric", text: "Leave the last line for whoever comes in late\ndripping, apologising to the coat hooks.\nHand them a cup. Start the verse again.\nThe song was always a room with the lamp left on." },
  { form: "fragment", text: "Weeks later. The room repainted, innocent as a verdict. Only the floorboard remembered, and it had the decency to creak just once, for the record, then behave." },
  { form: "fragment", text: "Nobody mentioned it at breakfast. The kettle boiled. The toast browned. Silence, served warm, passed around the table until somebody finally had the manners to break it." },
  { form: "fragment", text: "Item left: one glove, left hand, still holding warmth. Item found: the other glove, three streets away, adopted by a stranger who needed winter more than we needed symmetry." },
  { form: "fragment", text: "From the doorway, watching. That was the job nobody hired me for: hand over the coats, learn the room, wait for the part where watching becomes being needed." },
  { form: "fragment", text: "Rain in the third act, unscripted. We moved the chairs, the argument, the good plates. Under cover, everything dried into a smaller version of itself. Smaller was bearable." },
  { form: "fragment", text: "The message was short and practical about Tuesday. I read it standing in the hall. The house rearranged itself quietly around the news, like furniture learning a new room." },
  { form: "fragment", text: "A child asked it plainly, twice, with jam on their chin. The adults did surprise. The child did patience. Honest, it turns out, is mostly a matter of being asked again, slowly." },
  { form: "fragment", text: "Night shift. Lamps clocking on in sequence. The same room, different rules, no signature required. Whoever came next would find the story aired, swept, and left with the light on." },
  { form: "fragment", text: "What nobody said took its seat at the table and ate nothing, politely. We set a place for it anyway. That’s how the family does weather: by laying a table for it." },
  { form: "fragment", text: "Years later I’d tell it softer. That night nobody softened anything. We said it plain, in the kitchen light, and the plainness, like soup, was enough to stand over." },
  { form: "story", lang: "es", text: "A la semana siguiente, la vecina que no había dicho nada en todo este tiempo llamó a la puerta con una cazuela y noticias del barrio. La cosa sobre la que todos daban vueltas tenía un nombre, y nombrarla movió a toda la casa." },
  { form: "poem", lang: "es", text: "Entonces la lluvia entró de lado en el poema,\nno como símbolo, como interrupción, tamborileando el alféizar.\nMovimos las sillas. Movimos la discusión\nbajo techo, donde se secó hasta hacerse más pequeña." },
  { form: "story", lang: "fr", text: "Trois semaines plus tard, une voisine qui n'avait rien dit pendant tout ce temps a frappé avec un plat et des nouvelles de la rue. La chose autour de laquelle tout le monde tournait avait un nom, et le nommer a tout remis en mouvement." },
  { form: "fragment", lang: "fr", text: "Personne ne l'a mentionné au petit déjeuner. La bouilloire a bouilli. Le toast a bruni. Le silence, servi chaud, a circulé autour de la table jusqu'à ce que quelqu'un ait enfin la politesse de le briser doucement." },
  { form: "lyric", lang: "pt", text: "Canta outra vez desde a porta,\nonde os casacos pendem e a chaleira cantarola.\nO verso que errámos no inverno\nvolta vestido de primavera. Canta outra vez." },
  { form: "poem", lang: "pt", text: "Entretanto, algures, um comboio junta os seus passageiros,\num barco ensaia a partida. O mundo continua\nem paralelo, indiferente e gentil por turnos.\nA nossa cena, agora menor, cabe num bolso." },
  { form: "story", lang: "de", text: "Drei Wochen später klopfte eine Nachbarin, die die ganze Zeit nichts gesagt hatte, mit einem Auflauf und Neuigkeiten aus der Straße an. Die Sache, um die alle kreisten, hatte endlich einen Namen, und das Benennen brachte das ganze Zimmer wieder in Bewegung." },
  { form: "fragment", lang: "de", text: "Niemand erwähnte es beim Frühstück. Der Kessel kochte. Der Toast wurde braun. Schweigen, warm serviert, ging um den Tisch, bis jemand endlich die Manieren hatte, es zu brechen." },
  { form: "poem", lang: "ja", text: "それから雨が横から詩に入ってきた、\n象徴ではなく割り込みとして、窓辺を叩いた。\n私たちは椅子を動かした。言い合いを、\n屋根の下へ動かした。小さく乾く場所へ。" },
  { form: "fragment", lang: "ja", text: "何週間も後、部屋は塗り直され、判決のように無実だった。床板だけが覚えていて、一度だけきしむ礼儀を忘れなかった。それから大人しくした。" },
  { form: "story", lang: "ko", text: "3주 후, 그동안 아무 말도 하지 않던 이웃이 캐서롤과 거리의 소식을 가지고 문을 두드렸다. 모두가 맴돌던 그 일에 드디어 이름이 붙었고, 이름을 붙이자 방 안 모두의 마음이 다시 움직였다." },
  { form: "lyric", lang: "ko", text: "현관 앞에서 다시 불러 봐,\n코트가 걸리고 주전자가 흥얼거리는 그곳에서.\n겨울에 틀렸던 절이\n봄옷을 입고 돌아온다. 다시 불러 봐." },
];

export const OPENINGS: Opening[] = [
  { form: "story", title: "The Last Ferry Home", tags: ["ferry", "wedding", "jam"], text: "The last ferry of the season leaves at six with eleven passengers, one wedding dress in a garment bag, and a crate of somebody’s grandmother’s jam. The captain reads the manifest twice, then adds a twelfth name in pencil: weather." },
  { form: "story", title: null, text: "At the laundrette on Mill Street, a man is washing a wedding suit at midnight, one sleeve at a time, while the dryers argue among themselves. He’s been here three nights running. The attendant has stopped asking why." },
  { form: "story", title: "Instructions Found in a Coat", text: "The coat came from a charity shop with instructions in the pocket, handwritten: “feed the cat, water the fern, don’t believe the brother.” There was no cat in the shop. There was a fern by the till, thriving suspiciously." },
  { form: "poem", title: null, text: "At dawn the allotments hold their breath,\nrows of cabbages doing guard duty.\nA gate clicks somewhere. Frost signs\nits name on every leaf, then leaves." },
  { form: "poem", title: "What the Night Bus Saw", text: "The night bus knows the city’s seams:\nthe lit doorway, the fox crossing,\nthe man who waves at the depot\nas if it were a ship coming in." },
  { form: "poem", title: null, text: "She irons her husband’s shirts in the window\nwhere the street can inspect her competence.\nFold, she says to nobody. Fold.\nThe steam rises like a small, white opinion." },
  { form: "lyric", title: "Kettle Song for Bad Days", tags: ["kettle", "bad days"], text: "Put the kettle on, love, put it on,\nbad days soften in the steam.\nThree cups for whoever’s coming,\none for the weather, one for the dream." },
  { form: "lyric", title: null, text: "We march the furniture around the front room\nlike a small, defeated army,\nsofa surrendering to the corner at last.\nHome is just the place where the chairs stand down." },
  { form: "lyric", title: "Platform Song, Rain", text: "Platform song, rain on the awning,\ntickets damp in a stranger’s hand.\nEverybody’s rehearsing departures.\nNobody knows the words to staying." },
  { form: "fragment", title: null, text: "Item: one umbrella, red, found open in a doorway during rain. Owner unknown. Weather unrepentant. The umbrella has opinions about the doorway and intends to keep them through winter." },
  { form: "fragment", title: "Small Hours, Harbour Wall", tags: ["harbour", "gulls", "small hours"], text: "Harbour wall, 4 a.m. A man feeding gulls from a bag marked bread, apologising to each one personally. The tide going out like a guest who finally found the door." },
  { form: "fragment", title: null, tags: ["dog", "bus"], text: "The dog has learned the bus timetable by heart and objects, formally, to the 7:15. Barking at departures is a job. He takes it seriously. He’s never late." },
  { form: "story", title: "La casa del faro", tags: ["faros", "isla", "invierno"], lang: "es", text: "La casa del faro lleva diez años vacía, con las contraventanas cerradas y una llave en la caja del tendedero, por si alguien pregunta. El pueblo dice que nadie la quiere porque el camino se inunda cada noviembre." },
  { form: "poem", title: null, tags: ["mer", "aube"], lang: "fr", text: "À l'aube le port retient son souffle,\nles barques tirées sur la grève encore froides.\nQuelque part une porte claque doucement,\net le matin se charge du reste, sans bruit." },
  { form: "fragment", title: "Bilhete sem destino", tags: ["comboio", "bilhete"], lang: "pt", text: "O bilhete foi comprado para uma estação onde ninguém desce, numa linha que acaba numa ponte interrompida. O passageiro guarda-o no bolso há três estações, lendo-o em voz baixa como quem reza sem pressa." },
  { form: "lyric", title: null, tags: ["港", "朝"], lang: "ja", text: "朝の港は息を止めている、\n引き上げられた船がまだ冷えている。\nどこかで戸がそっと鳴り、\n朝に残りを任せる。" },
  { form: "story", title: "Der letzte Bäcker", tags: ["bäckerei", "dorf", "winter"], lang: "de", text: "Der letzte Bäcker im Dorf schließt im Januar, nach vierzig Jahren, und der Sauerteig geht mit ihm, wenn ihn niemand haben will. Der Teig ist älter als das Haus, heißt es, und hat zwei Brände überlebt." },
  { form: "poem", title: "새벽 시장", tags: ["시장", "새벽"], lang: "ko", text: "새벽 시장은 아직 어둡고,\n생선 가게 불빛이 물웅덩이에 흔들린다.\n할머니는 두 개의 바구니를 들고,\n이름을 부르듯 채소를 고른다." },
];
