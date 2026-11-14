import { Node, mergeAttributes } from "@tiptap/core"

/**
 * Editor vocabulary beyond StarterKit. Both nodes serialise to exactly the
 * HTML the server's sanitiser allows (`span[data-variable]`,
 * `a[data-type=button]`), so what the board sees is what gets stored.
 */

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    variable: {
      insertVariable: (name: string) => ReturnType
    }
    emailButton: {
      setEmailButton: (attrs: { href: string; label: string }) => ReturnType
    }
  }
}

/** `{{first_name}}` as an atomic chip: it can be deleted, not half-edited into `{{first_nme}}`. */
export const Variable = Node.create({
  name: "variable",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      name: {
        default: "",
        parseHTML: (element) => element.getAttribute("data-variable") ?? "",
        renderHTML: (attributes) => ({
          "data-variable": attributes.name as string,
        }),
      },
    }
  },

  parseHTML() {
    return [{ tag: "span[data-variable]" }]
  },

  renderHTML({ node, HTMLAttributes }) {
    return [
      "span",
      mergeAttributes(HTMLAttributes),
      `{{${node.attrs.name as string}}}`,
    ]
  },

  renderText({ node }) {
    return `{{${node.attrs.name as string}}}`
  },

  addCommands() {
    return {
      insertVariable:
        (name) =>
        ({ commands }) =>
          commands.insertContent({ type: this.name, attrs: { name } }),
    }
  },
})

/** A call-to-action button. Rendered as a table-based button in the actual mail. */
export const EmailButton = Node.create({
  name: "emailButton",
  group: "block",
  atom: true,
  selectable: true,
  draggable: true,

  addAttributes() {
    return {
      href: {
        default: "",
        parseHTML: (element) => element.getAttribute("href") ?? "",
      },
      label: {
        default: "",
        parseHTML: (element) => element.textContent ?? "",
        renderHTML: () => ({}),
      },
    }
  },

  parseHTML() {
    // Above the link mark, which would otherwise claim every `a[href]`.
    return [{ tag: 'a[data-type="button"]', priority: 1000 }]
  },

  renderHTML({ node }) {
    return [
      "a",
      { "data-type": "button", href: node.attrs.href as string },
      node.attrs.label as string,
    ]
  },

  renderText({ node }) {
    return `${node.attrs.label as string}: ${node.attrs.href as string}`
  },

  addCommands() {
    return {
      setEmailButton:
        (attrs) =>
        ({ commands, state }) => {
          const selected = state.selection as {
            node?: { type: { name: string } }
          }
          if (selected.node?.type.name === this.name) {
            return commands.updateAttributes(this.name, attrs)
          }
          // A fresh paragraph after it keeps the caret out of the atom, so the
          // next insert (an image, say) cannot replace the button.
          return commands.insertContent([
            { type: this.name, attrs },
            { type: "paragraph" },
          ])
        },
    }
  },
})

/**
 * Older campaigns stored placeholders as plain `{{name}}` text. Turn those
 * into chips before loading, leaving attributes (a `{{portal_url}}` link
 * target) alone.
 */
export function chipifyVariables(html: string): string {
  // Already written by this editor: chips are in place.
  if (html.includes("data-variable=")) return html
  return html.replace(
    /(^|>)([^<]*)/g,
    (_match, open: string, text: string) =>
      open +
      text.replace(/\{\{\s*([a-z0-9_]+)\s*\}\}/gi, (whole, name: string) =>
        name === "else"
          ? whole
          : `<span data-variable="${name}">{{${name}}}</span>`
      )
  )
}
