// Per-shard daily-line tables (daily line round, ruling T4).
//
// English carries 42 lines; Spanish and Japanese carry 28 each, authored
// natively in their own shard — not translated into place. Every other
// shard falls back to the English table. Each line is concrete, plain,
// and unfinished: at most twelve words, ending mid-sentence, with no
// dates, news, or decoration. The same tables serve the simulator and
// any later backend; a thread stores only the line id, and the words
// are resolved from here by id so copies cannot drift.
import { dailyLineIndex, primaryLanguageSubtag } from "@/domain/rules";
import type { DailyLine } from "@/domain/types";

export const DAILY_LINE_TABLES: Record<string, readonly string[]> = {
  en: [
    "the ferry was late again, and",
    "she left the kettle on while",
    "at the top of the stairs we",
    "the letter had waited all winter before",
    "nobody noticed the gate swinging until",
    "he kept the ticket stub tucked away for",
    "the kitchen window rattled louder when",
    "a key lay under the doormat wrapped in",
    "we found the map folded inside the",
    "the night bus stopped beside the",
    "she counted the jars on the shelf and",
    "the orchard gate stood open toward",
    "a cold draught from the cellar pushed against",
    "the postcard arrived without a stamp because",
    "he mended the fence with wire from a",
    "the timetable had changed again, and",
    "beside the harbour wall a man fed the gulls and",
    "the receipt in her pocket listed the total before",
    "the bucket under the leak filled slowly while",
    "nobody had watered the tomato plants since",
    "the green sweater still hung by the door for",
    "she wrote the address twice on the envelope and",
    "the footbridge over the ditch creaked under",
    "a sparrow had built its nest inside the",
    "the porch light stayed on all night because",
    "he borrowed the ladder from the shed without",
    "the ledger lay open on the counter near",
    "a teacup sat cooling beside the sink while",
    "the washline sagged under the weight of",
    "rain hammered the greenhouse roof until",
    "the bench by the gatepost faced across",
    "she folded the newspaper into quarters and",
    "the glove on the platform seat waited for",
    "a wheelbarrow of stones stood between",
    "the allotment path flooded after every storm and",
    "he pinned the photograph to the corkboard with",
    "the satchel under the bench held a notebook and",
    "frost had covered the car windows by the time",
    "the stairwell smelled of paint and somebody's lunch because",
    "she carried the milk crate down the back stairs to",
    "the doormat hid a note written for",
    "across the harbour the gulls were settling for",
  ],
  es: [
    "el faro llevaba años apagado y",
    "dejó la tetera al fuego mientras",
    "en lo alto de la escalera esperaba una caja con",
    "la carta esperó todo el invierno hasta",
    "nadie vio la puerta del jardín abierta desde",
    "guardó el billete doblado en el bolsillo para",
    "la ventana de la cocina temblaba cuando",
    "bajo el felpudo había una llave envuelta en",
    "el mapa estaba doblado dentro de la",
    "el autobús de noche paró junto al",
    "contó las latas de la despensa y",
    "el portón del huerto quedó abierto hacia",
    "una corriente del sótano empujaba contra",
    "la postal llegó sin sello porque",
    "arregló la cerca con alambre de una",
    "el horario había cambiado otra vez y",
    "junto al muro del puerto un hombre echaba pan a",
    "el recibo del bolsillo sumaba el total antes de",
    "el cubo bajo la gotera se llenaba despacio mientras",
    "nadie había regado los tomates desde",
    "el jersey verde seguía colgado junto a",
    "escribió la dirección dos veces en el sobre y",
    "la pasarela sobre la zanja crujía bajo",
    "un gorrión había hecho el nido dentro de",
    "la luz del porche quedó encendida porque",
    "pidió prestada la escalera del cobertizo sin",
    "el libro de cuentas esperaba abierto sobre",
    "una taza de té se enfriaba junto al fregadero mientras",
  ],
  ja: [
    "朝の港で船の汽笛が鳴って",
    "駅のベンチで傘を忘れた女が",
    "雨漏りの下にバケツを置いて",
    "古い机の引き出しに鍵があって",
    "窓辺の鉢植えに水をやるのを忘れて",
    "夜明け前の線路に霜が降りて",
    "台所の窓が風で鳴りながら",
    "玄関の前に置き傘が倒れて",
    "階段の途中で鞄の中身を確認して",
    "裏庭のトマトが熟れるのを待って",
    "港の壁伝いに猫が歩いて",
    "郵便受けに新聞が挟まって",
    "古い手帳の間で押し花を見つけて",
    "雨上がりの橋の上で傘をさして",
    "隣の家の垣根の陰に自転車があって",
    "朝食用のパンが焼けるのを待ちながら",
    "引き出しの奥で切符の半券を見つけて",
    "夕方の港に鳶が何羽も舞って",
    "台所の棚でカップが欠けているのに",
    "小道の向こうで犬が吠えるたびに",
    "閉まっていた倉庫の戸を開けて",
    "川辺の葦の間で鴨が羽ばたいて",
    "門柱の陰に郵便配達の自転車があって",
    "窓ガラスに霜の花が咲いて",
    "夕焼けの中を電車が走って",
    "洗濯物に手を伸ばして",
    "倉庫の裏で薪を割る音がして",
    "帰り道の街灯の下で猫がこちらを見て",
  ],
};

/** The table shard a reader shard reads: its own when one exists, else English (ruling T4). */
export function dailyLineTableShard(shard: string): string {
  const primary = primaryLanguageSubtag(typeof shard === "string" ? shard : "");
  return primary !== "" && DAILY_LINE_TABLES[primary] !== undefined ? primary : "en";
}

function lineIdFor(tableShard: string, index: number): string {
  return `${tableShard}-${String(index).padStart(3, "0")}`;
}

/**
 * Resolve a line id to its words ("es-004" -> the Spanish table, entry
 * four). Anything unrecognised — a wrong shape, an unknown shard, an
 * index past the table — resolves to null, which callers treat as an
 * ordinary headless opening.
 */
export function resolveDailyLine(
  id: unknown,
): { id: string; text: string; lang: string } | null {
  if (typeof id !== "string") return null;
  const match = /^([a-z]{2,8})-(\d{3})$/.exec(id.trim());
  if (match === null) return null;
  const tableShard = match[1] ?? "";
  const lines = DAILY_LINE_TABLES[tableShard];
  if (lines === undefined) return null;
  const text = lines[Number(match[2])];
  if (text === undefined) return null;
  return { id: lineIdFor(tableShard, Number(match[2])), text, lang: tableShard };
}

/**
 * One shard's line for one local spool day: the same entry for every
 * reader of the shard that day (plan rule 1), picked by the domain's
 * per-shard rotation over the table this shard reads. Null only when
 * the date holds no usable local day.
 */
export function dailyLineForDate(date: string, shard: string): DailyLine | null {
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const tableShard = dailyLineTableShard(shard);
  const lines = DAILY_LINE_TABLES[tableShard] ?? [];
  if (lines.length === 0) return null;
  const index = dailyLineIndex(date, tableShard, lines.length);
  const text = lines[index];
  if (text === undefined) return null;
  return { id: lineIdFor(tableShard, index), text, date, lang: tableShard };
}
