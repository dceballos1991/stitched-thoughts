export type IncomingStitch = {
  form: "story" | "poem" | "lyric" | "fragment";
  text: string;
};

export type Opening = {
  form: "story" | "poem" | "lyric" | "fragment";
  title: string | null;
  text: string;
};

export const INCOMING: IncomingStitch[] = [
  { form: "story", text: "Three weeks later, a neighbour who had said nothing through all of it knocked with a casserole and news from the street. The thing everyone had been circling finally had a name, and naming it made the whole room move again." },
  { form: "story", text: "Until that moment I had only been watching from the doorway, hired hands folded, learning the room by heart. Then someone handed me the thing that mattered, and I understood the scene had been waiting for a witness all along." },
  { form: "story", text: "Nobody laughed, which was worse than laughter. The kettle boiled, the clock did its small official ticking, and into the silence came the creak of the floorboard that had betrayed everyone all week, right on cue, unhelped." },
  { form: "story", text: "What stayed with me was not the argument but the object left behind on the table afterwards: still warm, still useless, still somehow accused. I picked it up a week later and found my hands already knew what to do with it." },
  { form: "story", text: "So I did the smallest brave thing available, which was to stay. I made tea for people who had stopped expecting tea, set out chairs, and let the conversation happen at the speed of cooling cups." },
  { form: "story", text: "By night the same place belonged to different rules. Lamps came on in sequence, like small moons being clocked in, and whoever arrived next would find the story changed hands without anyone signing for it." },
  { form: "story", text: "The message, when it came, was not the one rehearsed for. It was shorter, kinder, and entirely practical about Tuesday. I read it standing up in the hall, coat half on, while the house quietly rearranged itself around the news." },
  { form: "story", text: "A child asked the question nobody had dared to phrase, simply, at the table, with food on their chin. The adults performed surprise. The child, unimpressed, asked it again, slower, granting us the chance to be honest this time." },
  { form: "story", text: "Then the weather intervened, rudely, the way weather does in stories that have run out of polite options. Rain found every unfinished sentence in the room, and we all had to move, gather things, and start again under cover." },
  { form: "story", text: "Years later I would tell it differently, softer at the edges, as if the hard part had been weather rather than choice. But that night, first telling, nobody softened anything. We said it plain, and the plainness held us up." },
  { form: "poem", text: "Then rain came into the poem sideways,\nnot as symbol, as interruption, drumming the sill.\nWe moved the chairs. We moved the argument\nundercover, where it dried into something smaller." },
  { form: "poem", text: "From the doorway I had only watched\nthe light do its work on your hands.\nNow someone hands me the cup, the pen, the door.\nWitness is work too. I clock in." },
  { form: "poem", text: "Item: the thing kept in a drawer, unopened,\nbeside batteries, beside string, beside other promises.\nItem: the name we say only to the kettle.\nItem: morning, arriving anyway, with its bill." },
  { form: "poem", text: "Weeks later the room looks innocent.\nPaint dries. A plant forgives. Only\nthe floorboard remembers, and it is tactful,\ncreaking just once, for the record, softly." },
  { form: "poem", text: "Meanwhile, elsewhere, a train gathers its passengers,\na ferry practices leaving. The world continues\nin parallel, indifferent and kind by turns.\nOur scene, smaller now, fits in a pocket." },
  { form: "poem", text: "Everyone expected the grand gesture. Instead:\nsoup, ladder, dry socks, a chair dragged\ninto the light. Grace, it turns out,\nkeeps a toolbox and knows the stairs." },
  { form: "poem", text: "At night the house votes with its noises.\nPipes argue. Pigeons reorganise the roof.\nSomewhere a tap drips the seconds out,\nand we are all still awake, keeping score." },
  { form: "poem", text: "The letter was shorter than the silence.\nThree lines and a practical question about Tuesday.\nWe read it standing, coats half on,\nwhile the hall light made saints of us briefly." },
  { form: "poem", text: "What nobody said sat down at the table\nand ate nothing, politely, through every course.\nWe set a place for it anyway.\nThat, more than hunger, was the family meal." },
  { form: "poem", text: "So leave one line unrhymed, one door unlatched.\nThe next voice is already warming its hands.\nIt will bring its own weather and its own chair,\nand the poem, relieved, will make room again." },
  { form: "lyric", text: "Sing it again from the doorway,\nwhere the coats hang and the kettle hums.\nThe verse we got wrong in winter\ncomes back dressed for spring. Sing it again." },
  { form: "lyric", text: "By morning the song had changed its shirt,\nsame tune, different tiredness.\nWe carried it downstairs like a plant,\nset it in the light, and let it argue with the radio." },
  { form: "lyric", text: "You kept time with a spoon on the good cups,\nbrave as a drummer in a kitchen band.\nEvery chorus needs a witness with crockery.\nWe were the band. We were the whole parade." },
  { form: "lyric", text: "Hum low now, the night is doing its rounds,\nlift by lift, stair by stair, lamp by lamp.\nThe building sleeps with its shoes off.\nWe keep the beat for the morning people." },
  { form: "lyric", text: "The phone lit up mid-verse and nobody stopped singing.\nSome verses are for the person not yet arrived.\nWe left the chorus open like a door,\nand the hallway filled with somebody's name." },
  { form: "lyric", text: "Rain took the roof apart politely,\nnote by note, until we were dancing\nin the kitchen shallows of the chorus.\nWet socks, dry jokes. The song floated anyway." },
  { form: "lyric", text: "There is an empty place in the second verse,\na chair kept warm by the music.\nWe sing around it carefully, the way\ntraffic learns a roundabout. It stays in the song." },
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
  { form: "fragment", text: "What nobody said took its seat at the table and ate nothing, politely. We set a place for it anyway. That is how the family does weather: by laying a table for it." },
  { form: "fragment", text: "Years later I would tell it softer. That night nobody softened anything. We said it plain, in the kitchen light, and the plainness, like soup, was enough to stand over." },
];

export const OPENINGS: Opening[] = [
  { form: "story", title: "The Last Ferry Home", text: "The last ferry of the season leaves at six with eleven passengers, one wedding dress in a garment bag, and a crate of somebody's grandmother's jam. The captain reads the manifest twice, then adds a twelfth name in pencil: weather." },
  { form: "story", title: null, text: "At the laundrette on Mill Street, a man is washing a wedding suit at midnight, one sleeve at a time, while the dryers argue among themselves. He has been here three nights running. The attendant has stopped asking why." },
  { form: "story", title: "Instructions Found in a Coat", text: "The coat came from a charity shop with instructions in the pocket, handwritten: feed the cat, water the fern, do not believe the brother. There was no cat in the shop. There was a fern by the till, thriving suspiciously." },
  { form: "poem", title: null, text: "At dawn the allotments hold their breath,\nrows of cabbages doing guard duty.\nA gate clicks somewhere. Frost signs\nits name on every leaf, then leaves." },
  { form: "poem", title: "What the Night Bus Saw", text: "The night bus knows the city's seams:\nthe lit doorway, the fox crossing,\nthe man who waves at the depot\nas if it were a ship coming in." },
  { form: "poem", title: null, text: "She irons her husband's shirts in the window\nwhere the street can inspect her competence.\nFold, she says to nobody. Fold.\nThe steam rises like a small, white opinion." },
  { form: "lyric", title: "Kettle Song for Bad Days", text: "Put the kettle on, love, put it on,\nbad days soften in the steam.\nThree cups for whoever is coming,\none for the weather, one for the dream." },
  { form: "lyric", title: null, text: "We march the furniture around the front room\nlike a small, defeated army,\nsofa surrendering to the corner at last.\nHome is just the place where the chairs stand down." },
  { form: "lyric", title: "Platform Song, Rain", text: "Platform song, rain on the awning,\ntickets damp in a stranger's hand.\nEverybody is rehearsing departures.\nNobody knows the words to staying." },
  { form: "fragment", title: null, text: "Item: one umbrella, red, found open in a doorway during rain. Owner unknown. Weather unrepentant. The umbrella has opinions about the doorway and intends to keep them through winter." },
  { form: "fragment", title: "Small Hours, Harbour Wall", text: "Harbour wall, 4 a.m. A man feeding gulls from a bag marked bread, apologising to each one personally. The tide going out like a guest who finally found the door." },
  { form: "fragment", title: null, text: "The dog has learned the bus timetable by heart and objects, formally, to the 7:15. Barking at departures is a job. He takes it seriously. He is never late." },
];
