import { escapeHTML } from "./emoji";
import { HTML_FORMAT } from "./formatting";

export const POST_KEY = "chat.skye.post";

type Content = Record<string, any>;

const heading = (title: string) => `<strong>${escapeHTML(title)}</strong><br><br>`;

export const withTitle = (title: string, content: Content, media?: Content): Content => ({
  ...content,
  body: `${title}\n\n${content.body}`,
  format: HTML_FORMAT,
  formatted_body: heading(title) + (content.formatted_body ?? escapeHTML(content.body).replace(/\n/g, "<br>")),
  [POST_KEY]: { title, ...(media ? { media } : {}) },
});

export const postOf = (content: Content) => {
  const title: string | undefined = content[POST_KEY]?.title;
  const media: Content | undefined = content[POST_KEY]?.media;
  const body = String(content.body ?? "");
  if (title && body.startsWith(`${title}\n\n`))
    return {
      title,
      media,
      content: {
        ...content,
        body: body.slice(title.length + 2),
        ...(content.formatted_body?.startsWith(heading(title)) ? { formatted_body: content.formatted_body.slice(heading(title).length) } : {}),
      },
    };
  const [first = "", ...rest] = body.split("\n");
  return { title: first, media, content: { ...content, body: rest.join("\n").trim(), format: undefined, formatted_body: undefined } };
};
