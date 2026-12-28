// Renders JSX to HTML, for the website and for bin/reports' private page.
// TypeScript and tsx compile JSX to calls of `jsx`, which they import from the
// `jsxImportSource` in tsconfig.json; package.json's `imports` points that name
// here. Elements become text as soon as they are created, so there is nothing
// to hydrate and no page sends a script.

/** HTML that is ready to send. Any other text is escaped. */
export class Html {
  constructor(readonly text: string) {}
  toString() {
    return this.text;
  }
}

/** What JSX may hold. As in React, `false` and missing values show nothing. */
export type Child =
  Html | string | number | boolean | null | undefined | readonly Child[];

const escapes: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#x27;",
};
const escape = (text: string) =>
  text.replace(/[&<>"']/g, (character) => escapes[character]);

function render(child: Child): string {
  if (child instanceof Html) return child.text;
  if (typeof child === "string") return escape(child);
  if (typeof child === "number") return String(child);
  if (typeof child === "object" && child) return child.map(render).join("");
  return "";
}

type Component<Props> = (props: Props) => Child;

// Elements that have no content or closing tag.
const empty = new Set(["br", "img", "link", "meta"]);

export function jsx<Props extends object>(
  type: string | Component<Props>,
  props: Props,
) {
  if (typeof type !== "string") return new Html(render(type(props)));
  const { children, ...attributes } = props as { children?: Child };
  let tag = `<${type}`;
  for (const [name, value] of Object.entries(attributes))
    if (value !== undefined)
      tag += ` ${name === "className" ? "class" : name}="${escape(String(value))}"`;
  return new Html(
    empty.has(type) ? `${tag}/>` : `${tag}>${render(children)}</${type}>`,
  );
}
export { jsx as jsxs };
export const Fragment = ({ children }: { children?: Child }) => children;

// The attributes the pages use, so that a mistyped one fails the type check.
type Attribute =
  | "alt"
  | "charset"
  | "className"
  | "content"
  | "dateTime"
  | "height"
  | "href"
  | "http-equiv"
  | "id"
  | "lang"
  | "media"
  | "name"
  | "property"
  | "rel"
  | "sizes"
  | "src"
  | "type"
  | "width"
  | `aria-${string}`;
type Attributes = { [Name in Attribute]?: string | number } & {
  children?: Child;
};

// How TypeScript checks JSX.
export namespace JSX {
  export type Element = Html;
  export type ElementType = string | Component<any>;
  export interface ElementChildrenAttribute {
    children: unknown;
  }
  export interface IntrinsicElements {
    [tag: string]: Attributes;
  }
}
