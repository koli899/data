import "server-only";
import { shellCall, shellCollection, toShell } from "@/shared/mongo/print";
import type { Doc } from "./values";

const num = (v: unknown) => (v === null || v === undefined ? undefined : Number(v));
/** The server spells out every setting of a language. Only those that someone chose are worth showing. */
const USUAL_COLLATION: Doc = { caseLevel: false, caseFirst: "off", strength: 3, numericOrdering: false, alternate: "non-ignorable", maxVariable: "punct", normalization: false, backwards: false };
const collation = (value: unknown) => (value ? Object.fromEntries(Object.entries(value as Doc).filter(([k, v]) => k !== "version" && String(v) !== String(USUAL_COLLATION[k]))) : undefined);
const given = (options: Doc) => Object.fromEntries(Object.entries(options).filter(([, v]) => v !== undefined && v !== null && v !== false));

/** What an index covers. A text index lists its fields as weights, and says _fts where they belong. */
export function indexKeys(index: Doc): Doc {
  const keys: [string, unknown][] = [];
  for (const [name, way] of Object.entries((index.key ?? {}) as Doc)) {
    if (name === "_fts") for (const field of Object.keys((index.weights ?? {}) as Doc)) keys.push([field, "text"]);
    else if (name !== "_ftsx") keys.push([name, typeof way === "string" ? way : Number(way)]);
  }
  return Object.fromEntries(keys);
}

const usualName = (keys: Doc) => Object.entries(keys).map(([k, v]) => `${k}_${v}`).join("_");
export function createIndexText(collection: string, index: Doc): string {
  const keys = indexKeys(index), weights = index.weights as Doc | undefined;
  const options = given({
    unique: index.unique, sparse: index.sparse, partialFilterExpression: index.partialFilterExpression, expireAfterSeconds: num(index.expireAfterSeconds), collation: collation(index.collation), hidden: index.hidden,
    weights: weights && Object.values(weights).some((w) => Number(w) !== 1) ? weights : undefined, default_language: index.default_language === "english" ? undefined : index.default_language,
    wildcardProjection: index.wildcardProjection, name: index.name === usualName(keys) ? undefined : index.name,
  });
  return shellCall(shellCollection(collection), [["createIndex", keys, ...(Object.keys(options).length ? [options] : [])]]);
}

/** The statements that would make this collection or view again. */
export function definitionText(name: string, type: string | undefined, options: Doc, indexes: Doc[]): string {
  if (type === "view") {
    const language = collation(options.collation);
    return `db.createView(${JSON.stringify(name)}, ${JSON.stringify(String(options.viewOn))}, ${toShell(options.pipeline ?? [], 80)}${language ? `, ${toShell({ collation: language })}` : ""});`;
  }
  const { clusteredIndex, timeseries, collation: language, ...rest } = options;
  const { bucketMaxSpanSeconds, bucketRoundingSeconds, ...time } = (timeseries ?? {}) as Doc;
  const all = given({
    ...rest, collation: collation(language), clusteredIndex: clusteredIndex && typeof clusteredIndex === "object" ? given({ key: (clusteredIndex as Doc).key, unique: true, name: (clusteredIndex as Doc).name }) : undefined,
    timeseries: timeseries ? (time.granularity ? time : { ...time, bucketMaxSpanSeconds, bucketRoundingSeconds }) : undefined,
  });
  const create = `db.createCollection(${JSON.stringify(name)}${Object.keys(all).length ? `, ${toShell(all, 80)}` : ""});`;
  return [create, ...indexes.filter((i) => i.name !== "_id_" && i.clustered !== true).map((i) => `${createIndexText(name, i)};`)].join("\n\n");
}
