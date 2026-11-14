import * as React from "react"
import {
  EditorContent,
  useEditor,
  useEditorState,
  type Editor,
} from "@tiptap/react"
import StarterKit from "@tiptap/starter-kit"
import Image from "@tiptap/extension-image"
import { Placeholder } from "@tiptap/extensions"
import {
  Bold,
  Braces,
  Heading2,
  Heading3,
  ImagePlus,
  Italic,
  Link2,
  List,
  ListOrdered,
  Minus,
  MousePointerClick,
  Quote,
  Redo2,
  Underline as UnderlineIcon,
  Undo2,
} from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { Toggle } from "@/components/ui/toggle"
import { errorMessage } from "@/lib/errors"
import { uploadFile } from "@/lib/upload-file"
import { cn } from "@/lib/utils"
import { EmailButton, Variable, chipifyVariables } from "./editor-nodes"

const VARIABLE_URL = /^\{\{\s*[a-z0-9_]+\s*\}\}$/i
const PORTAL = "{{portal_url}}"
const MAX_IMAGE_BYTES = 5 * 1024 * 1024
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"]

/** What a link or button may point at: http(s), mailto, or one merge variable. */
function normaliseUrl(raw: string): string | null {
  const value = raw.trim()
  if (!value) return null
  if (VARIABLE_URL.test(value)) return value
  if (/^mailto:/i.test(value)) return value
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return `mailto:${value}`
  const withScheme = /^https?:\/\//i.test(value) ? value : `https://${value}`
  try {
    const url = new URL(withScheme)
    return url.hostname.includes(".") ? url.toString() : null
  } catch {
    return null
  }
}

export interface CampaignEditorProps {
  /** Initial HTML. The editor is uncontrolled after mount; remount with a `key` to reset. */
  initialHtml: string
  onChange: (html: string, isEmpty: boolean) => void
  variables: { name: string; description: string }[]
  readOnly?: boolean
  invalid?: boolean
  id?: string
  "aria-describedby"?: string
}

/**
 * The campaign body editor. It only offers what renders reliably in mail
 * clients: headings, text marks, lists, quotes, links, buttons, images and
 * merge-variable chips. The server sanitises to the same vocabulary.
 */
export function CampaignEditor({
  initialHtml,
  onChange,
  variables,
  readOnly,
  invalid,
  id,
  ...aria
}: CampaignEditorProps) {
  const { t } = useTranslation("admin-email")
  const lastHtml = React.useRef<string | null>(null)
  const onChangeRef = React.useRef(onChange)
  React.useEffect(() => {
    onChangeRef.current = onChange
  })

  const editor = useEditor({
    editable: !readOnly,
    immediatelyRender: true,
    extensions: [
      StarterKit.configure({
        heading: { levels: [2, 3] },
        code: false,
        codeBlock: false,
        strike: false,
        link: {
          openOnClick: false,
          autolink: true,
          defaultProtocol: "https",
          isAllowedUri: (url) => normaliseUrl(url) !== null,
        },
      }),
      Image.configure({ inline: false, allowBase64: false }),
      Placeholder.configure({ placeholder: t("editor.placeholder") }),
      Variable,
      EmailButton,
    ],
    content: chipifyVariables(initialHtml),
    editorProps: {
      attributes: {
        class: "campaign-prose",
        ...(id ? { id } : {}),
        role: "textbox",
        "aria-multiline": "true",
        "aria-label": t("compose.body"),
        ...(invalid ? { "aria-invalid": "true" } : {}),
        ...(aria["aria-describedby"]
          ? { "aria-describedby": aria["aria-describedby"] }
          : {}),
      },
    },
    // Only real edits count: loading or normalising content is not a change.
    onCreate: ({ editor: e }) => {
      lastHtml.current = e.getHTML()
    },
    onUpdate: ({ editor: e }) => {
      const html = e.getHTML()
      if (html === lastHtml.current) return
      lastHtml.current = html
      onChangeRef.current(html, isVisiblyEmpty(e))
    },
  })

  React.useEffect(() => {
    // Silent: toggling editability is not an edit of the content.
    if (editor && editor.isEditable === !!readOnly)
      editor.setEditable(!readOnly, false)
  }, [editor, readOnly])

  return (
    <div
      className={cn(
        "campaign-editor overflow-hidden rounded-lg border bg-background transition-colors focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50",
        invalid && "border-destructive ring-destructive/20",
        readOnly && "bg-muted/40"
      )}
    >
      {!readOnly && editor ? (
        <Toolbar editor={editor} variables={variables} />
      ) : null}
      <EditorContent editor={editor} />
    </div>
  )
}

function isVisiblyEmpty(editor: Editor): boolean {
  let content = false
  editor.state.doc.descendants((node) => {
    if (content) return false
    if (node.isText && node.text?.trim()) content = true
    if (
      ["image", "emailButton", "variable", "horizontalRule"].includes(
        node.type.name
      )
    )
      content = true
    return !content
  })
  return !content
}

// --- toolbar ---------------------------------------------------------------------

function Toolbar({
  editor,
  variables,
}: {
  editor: Editor
  variables: { name: string; description: string }[]
}) {
  const { t } = useTranslation("admin-email")
  const state = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive("bold"),
      italic: e.isActive("italic"),
      underline: e.isActive("underline"),
      h2: e.isActive("heading", { level: 2 }),
      h3: e.isActive("heading", { level: 3 }),
      bullet: e.isActive("bulletList"),
      ordered: e.isActive("orderedList"),
      quote: e.isActive("blockquote"),
      link: e.isActive("link"),
      button: e.isActive("emailButton"),
      canUndo: e.can().undo(),
      canRedo: e.can().redo(),
    }),
  })
  const [dialog, setDialog] = React.useState<
    "link" | "button" | "image" | null
  >(null)

  const mark = (
    key: string,
    label: string,
    Icon: React.ComponentType<{ className?: string }>,
    pressed: boolean,
    run: () => void
  ) => (
    <Toggle
      key={key}
      size="sm"
      pressed={pressed}
      aria-label={label}
      title={label}
      onPressedChange={() => run()}
      className="min-h-9 min-w-9 sm:min-h-7 sm:min-w-7"
    >
      <Icon />
    </Toggle>
  )

  const chain = () => editor.chain().focus()

  return (
    <>
      <div
        role="toolbar"
        aria-label={t("editor.toolbar")}
        className="flex flex-wrap items-center gap-0.5 border-b bg-muted/30 p-1"
      >
        {mark("h2", t("editor.h2"), Heading2, state.h2, () =>
          chain().toggleHeading({ level: 2 }).run()
        )}
        {mark("h3", t("editor.h3"), Heading3, state.h3, () =>
          chain().toggleHeading({ level: 3 }).run()
        )}
        <Divider />
        {mark("bold", t("editor.bold"), Bold, state.bold, () =>
          chain().toggleBold().run()
        )}
        {mark("italic", t("editor.italic"), Italic, state.italic, () =>
          chain().toggleItalic().run()
        )}
        {mark(
          "underline",
          t("editor.underline"),
          UnderlineIcon,
          state.underline,
          () => chain().toggleUnderline().run()
        )}
        <Divider />
        {mark("bullet", t("editor.bullet"), List, state.bullet, () =>
          chain().toggleBulletList().run()
        )}
        {mark("ordered", t("editor.ordered"), ListOrdered, state.ordered, () =>
          chain().toggleOrderedList().run()
        )}
        {mark("quote", t("editor.quote"), Quote, state.quote, () =>
          chain().toggleBlockquote().run()
        )}
        <Divider />
        {mark("link", t("editor.link"), Link2, state.link, () =>
          setDialog("link")
        )}
        {mark(
          "button",
          t("editor.button"),
          MousePointerClick,
          state.button,
          () => setDialog("button")
        )}
        {mark("image", t("editor.image"), ImagePlus, false, () =>
          setDialog("image")
        )}
        {mark("hr", t("editor.divider"), Minus, false, () =>
          chain().setHorizontalRule().run()
        )}
        <Divider />
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="min-h-9 sm:min-h-7"
              />
            }
          >
            <Braces data-icon="inline-start" />
            {t("variables.insert")}
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="start"
            className="max-h-80 w-72 overflow-y-auto"
          >
            {variables
              .filter((v) => v.name !== "unsubscribe_url")
              .map((variable) => (
                <DropdownMenuItem
                  key={variable.name}
                  onClick={() => chain().insertVariable(variable.name).run()}
                  className="flex-col items-start gap-0"
                >
                  <span className="font-mono text-sm">{`{{${variable.name}}}`}</span>
                  <span className="text-xs text-muted-foreground">
                    {variable.description}
                  </span>
                </DropdownMenuItem>
              ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <div className="ml-auto flex gap-0.5">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={t("editor.undo")}
            title={t("editor.undo")}
            disabled={!state.canUndo}
            onClick={() => chain().undo().run()}
          >
            <Undo2 />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={t("editor.redo")}
            title={t("editor.redo")}
            disabled={!state.canRedo}
            onClick={() => chain().redo().run()}
          >
            <Redo2 />
          </Button>
        </div>
      </div>
      <LinkDialog
        editor={editor}
        open={dialog === "link"}
        onClose={() => setDialog(null)}
      />
      <ButtonDialog
        editor={editor}
        open={dialog === "button"}
        onClose={() => setDialog(null)}
      />
      <ImageDialog
        editor={editor}
        open={dialog === "image"}
        onClose={() => setDialog(null)}
      />
    </>
  )
}

function Divider() {
  return <span aria-hidden className="mx-0.5 h-5 w-px bg-border" />
}

// --- dialogs ---------------------------------------------------------------------

function UrlField({
  id,
  value,
  onChange,
  error,
}: {
  id: string
  value: string
  onChange: (value: string) => void
  error?: string | undefined
}) {
  const { t } = useTranslation("admin-email")
  return (
    <Field data-invalid={!!error}>
      <FieldLabel htmlFor={id}>{t("editor.url")}</FieldLabel>
      <Input
        id={id}
        value={value}
        inputMode="url"
        autoComplete="off"
        placeholder="https://"
        aria-invalid={!!error}
        onChange={(event) => onChange(event.target.value)}
      />
      <FieldDescription>
        {t("editor.urlHint")}{" "}
        <button
          type="button"
          className="font-medium text-foreground underline underline-offset-2"
          onClick={() => onChange(PORTAL)}
        >
          {t("editor.usePortal")}
        </button>
      </FieldDescription>
      <FieldError>{error}</FieldError>
    </Field>
  )
}

type DialogProps = { editor: Editor; open: boolean; onClose: () => void }

/** The form mounts on open, so it starts from the editor's current selection every time. */
function EditorDialog({
  open,
  onClose,
  busy,
  children,
}: {
  open: boolean
  onClose: () => void
  busy?: boolean
  children: React.ReactNode
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && !busy && onClose()}>
      <DialogContent>{open ? children : null}</DialogContent>
    </Dialog>
  )
}

function LinkDialog({ editor, open, onClose }: DialogProps) {
  return (
    <EditorDialog open={open} onClose={onClose}>
      <LinkForm editor={editor} onClose={onClose} />
    </EditorDialog>
  )
}

function LinkForm({
  editor,
  onClose,
}: {
  editor: Editor
  onClose: () => void
}) {
  const { t } = useTranslation("admin-email")
  const [url, setUrl] = React.useState(
    () => (editor.getAttributes("link").href as string | undefined) ?? ""
  )
  const [text, setText] = React.useState("")
  const [error, setError] = React.useState<string>()
  const [hasSelection] = React.useState(
    () => !editor.state.selection.empty || editor.isActive("link")
  )

  function apply(event: React.FormEvent) {
    event.preventDefault()
    const href = normaliseUrl(url)
    if (!href) {
      setError(t("editor.urlInvalid"))
      return
    }
    const chain = editor.chain().focus().extendMarkRange("link")
    if (hasSelection) chain.setLink({ href }).run()
    else
      chain
        .insertContent({
          type: "text",
          text:
            text.trim() ||
            (VARIABLE_URL.test(href) ? t("editor.portalText") : url.trim()),
          marks: [{ type: "link", attrs: { href } }],
        })
        .insertContent(" ")
        .run()
    onClose()
  }

  const remove = () => {
    editor.chain().focus().extendMarkRange("link").unsetLink().run()
    onClose()
  }

  return (
    <form onSubmit={apply} className="flex flex-col gap-4">
      <DialogHeader>
        <DialogTitle>{t("editor.linkTitle")}</DialogTitle>
      </DialogHeader>
      {!hasSelection ? (
        <Field>
          <FieldLabel htmlFor="link-text">{t("editor.linkText")}</FieldLabel>
          <Input
            id="link-text"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </Field>
      ) : null}
      <UrlField id="link-url" value={url} onChange={setUrl} error={error} />
      <DialogFooter>
        {editor.isActive("link") ? (
          <Button
            type="button"
            variant="ghost"
            className="mr-auto"
            onClick={remove}
          >
            {t("editor.removeLink")}
          </Button>
        ) : null}
        <Button type="button" variant="outline" onClick={onClose}>
          {t("common.cancel")}
        </Button>
        <Button type="submit">{t("editor.apply")}</Button>
      </DialogFooter>
    </form>
  )
}

function ButtonDialog({ editor, open, onClose }: DialogProps) {
  return (
    <EditorDialog open={open} onClose={onClose}>
      <ButtonForm editor={editor} onClose={onClose} />
    </EditorDialog>
  )
}

function ButtonForm({
  editor,
  onClose,
}: {
  editor: Editor
  onClose: () => void
}) {
  const { t } = useTranslation("admin-email")
  const [editing] = React.useState(() => editor.isActive("emailButton"))
  const [initial] = React.useState(() =>
    editor.isActive("emailButton") ? editor.getAttributes("emailButton") : {}
  )
  const [label, setLabel] = React.useState(
    (initial.label as string | undefined) ?? ""
  )
  const [url, setUrl] = React.useState(
    (initial.href as string | undefined) ?? ""
  )
  const [errors, setErrors] = React.useState<{ label?: string; url?: string }>(
    {}
  )

  function apply(event: React.FormEvent) {
    event.preventDefault()
    const href = normaliseUrl(url)
    const next = {
      ...(label.trim() ? {} : { label: t("editor.buttonLabelRequired") }),
      ...(href ? {} : { url: t("editor.urlInvalid") }),
    }
    setErrors(next)
    if (!href || !label.trim()) return
    editor
      .chain()
      .focus()
      .setEmailButton({ href, label: label.trim().slice(0, 80) })
      .run()
    onClose()
  }

  return (
    <form onSubmit={apply} className="flex flex-col gap-4">
      <DialogHeader>
        <DialogTitle>
          {editing ? t("editor.buttonEdit") : t("editor.buttonTitle")}
        </DialogTitle>
        <DialogDescription>{t("editor.buttonHint")}</DialogDescription>
      </DialogHeader>
      <Field data-invalid={!!errors.label}>
        <FieldLabel htmlFor="button-label">
          {t("editor.buttonLabel")}
        </FieldLabel>
        <Input
          id="button-label"
          value={label}
          maxLength={80}
          placeholder={t("editor.buttonPlaceholder")}
          aria-invalid={!!errors.label}
          onChange={(e) => setLabel(e.target.value)}
        />
        <FieldError>{errors.label}</FieldError>
      </Field>
      <UrlField
        id="button-url"
        value={url}
        onChange={setUrl}
        error={errors.url}
      />
      <DialogFooter>
        {editing ? (
          <Button
            type="button"
            variant="ghost"
            className="mr-auto"
            onClick={() => {
              editor.chain().focus().deleteSelection().run()
              onClose()
            }}
          >
            {t("editor.removeButton")}
          </Button>
        ) : null}
        <Button type="button" variant="outline" onClick={onClose}>
          {t("common.cancel")}
        </Button>
        <Button type="submit">
          {editing ? t("editor.apply") : t("editor.insert")}
        </Button>
      </DialogFooter>
    </form>
  )
}

function ImageDialog({ editor, open, onClose }: DialogProps) {
  const [busy, setBusy] = React.useState(false)
  return (
    <EditorDialog open={open} onClose={onClose} busy={busy}>
      <ImageForm
        editor={editor}
        onClose={onClose}
        busy={busy}
        setBusy={setBusy}
      />
    </EditorDialog>
  )
}

function ImageForm({
  editor,
  onClose,
  busy,
  setBusy,
}: {
  editor: Editor
  onClose: () => void
  busy: boolean
  setBusy: (busy: boolean) => void
}) {
  const { t } = useTranslation("admin-email")
  const [file, setFile] = React.useState<File | null>(null)
  const [alt, setAlt] = React.useState("")
  const [error, setError] = React.useState<string>()
  const preview = React.useMemo(
    () => (file ? URL.createObjectURL(file) : null),
    [file]
  )
  React.useEffect(
    () => () => void (preview && URL.revokeObjectURL(preview)),
    [preview]
  )

  function pick(next: File | undefined) {
    setError(undefined)
    if (!next) return
    if (!IMAGE_TYPES.includes(next.type)) return setError(t("editor.imageType"))
    if (next.size > MAX_IMAGE_BYTES) return setError(t("editor.imageSize"))
    setFile(next)
  }

  async function insert(event: React.FormEvent) {
    event.preventDefault()
    if (!file) return setError(t("editor.imageRequired"))
    setBusy(true)
    try {
      const uploaded = await uploadFile(file, "EMAIL_ATTACHMENT", {
        isPublic: true,
      })
      const width = await naturalWidth(preview)
      editor
        .chain()
        .focus()
        .insertContent([
          {
            type: "image",
            attrs: {
              src: uploaded.url,
              alt: alt.trim(),
              ...(width ? { width: Math.min(width, 504) } : {}),
            },
          },
          { type: "paragraph" },
        ])
        .run()
      onClose()
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={insert} className="flex flex-col gap-4">
      <DialogHeader>
        <DialogTitle>{t("editor.imageTitle")}</DialogTitle>
        <DialogDescription>{t("editor.imageHint")}</DialogDescription>
      </DialogHeader>
      <Field data-invalid={!!error}>
        <FieldLabel htmlFor="image-file">{t("editor.imageFile")}</FieldLabel>
        <Input
          id="image-file"
          type="file"
          accept={IMAGE_TYPES.join(",")}
          aria-invalid={!!error}
          onChange={(e) => pick(e.target.files?.[0])}
        />
        <FieldError>{error}</FieldError>
      </Field>
      {preview ? (
        <img
          src={preview}
          alt=""
          className="max-h-48 w-auto self-start rounded-md border"
        />
      ) : null}
      <Field>
        <FieldLabel htmlFor="image-alt">{t("editor.imageAlt")}</FieldLabel>
        <Input
          id="image-alt"
          value={alt}
          maxLength={200}
          onChange={(e) => setAlt(e.target.value)}
        />
        <FieldDescription>{t("editor.imageAltHint")}</FieldDescription>
      </Field>
      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={onClose}
        >
          {t("common.cancel")}
        </Button>
        <Button type="submit" disabled={busy}>
          {busy ? <Spinner data-icon="inline-start" /> : null}
          {t("editor.insert")}
        </Button>
      </DialogFooter>
    </form>
  )
}

function naturalWidth(src: string | null): Promise<number | null> {
  if (!src) return Promise.resolve(null)
  return new Promise((resolve) => {
    const img = new window.Image()
    img.onload = () => resolve(img.naturalWidth || null)
    img.onerror = () => resolve(null)
    img.src = src
  })
}
