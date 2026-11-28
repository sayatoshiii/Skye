import { sanitiseFilename } from "../matrix/utilities/attachments";

export const TAGS_KEY = "chat.skye.tags";
export const NOTE_KEY = "chat.skye.note";

const TAG_LIMIT = 12;
const TAG_LENGTH = 32;
const NOTE_LENGTH = 2000;

export type FileDetails = { name: string; tags: string[]; note: string };

const extension = (name: string) => /\.[a-z0-9]{1,8}$/i.exec(name)?.[0] ?? "";

export const cleanTag = (tag: string) => tag.trim().replace(/^#+/, "").replace(/\s+/g, "-").slice(0, TAG_LENGTH);

export const cleanTags = (tags: string[]) => [...new Map(tags.map(cleanTag).filter(Boolean).map((tag) => [tag.toLocaleLowerCase(), tag])).values()].slice(0, TAG_LIMIT);

export const detailsOf = (content: Record<string, any>): FileDetails => ({
  name: sanitiseFilename(content.filename ?? content.body ?? ""),
  tags: Array.isArray(content[TAGS_KEY]) ? cleanTags(content[TAGS_KEY].filter((tag: unknown) => typeof tag === "string")) : [],
  note: typeof content[NOTE_KEY] === "string" ? content[NOTE_KEY] : "",
});

export const withDetails = <C extends Record<string, any>>(content: C, details: FileDetails): C => {
  const original = sanitiseFilename(content.filename ?? content.body ?? "");
  const typed = sanitiseFilename(details.name.trim()) || original;
  const name = extension(typed) || !extension(original) ? typed : `${typed}${extension(original)}`;
  const tags = cleanTags(details.tags);
  const note = details.note.trim().slice(0, NOTE_LENGTH);
  const { [TAGS_KEY]: _tags, [NOTE_KEY]: _note, ...rest } = content;
  return { ...rest, body: name, filename: name, ...(tags.length ? { [TAGS_KEY]: tags } : {}), ...(note ? { [NOTE_KEY]: note } : {}) } as unknown as C;
};

export const sameDetails = (a: FileDetails, b: FileDetails) => a.name === b.name && a.note === b.note && a.tags.join("\u0000") === b.tags.join("\u0000");
