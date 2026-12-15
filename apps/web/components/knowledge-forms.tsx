import { KNOWLEDGE_CATEGORIES } from "@zion/validators";
import { Field, Input, Select, Textarea } from "@zion/ui/components/form";
import { label } from "@/lib/format";

const ACCEPT = ".pdf,.docx,.md,.markdown,.txt";

export function CategorySelect({
  id,
  defaultValue = "other",
}: {
  id: string;
  defaultValue?: string;
}) {
  return (
    <Field label="Category" htmlFor={id}>
      <Select id={id} name="category" defaultValue={defaultValue}>
        {KNOWLEDGE_CATEGORIES.map((c) => (
          <option key={c} value={c}>
            {label(c)}
          </option>
        ))}
      </Select>
    </Field>
  );
}

export function FileField({ id }: { id: string }) {
  return (
    <Field
      label="File"
      htmlFor={id}
      hint="PDF, Word (.docx), Markdown or text, up to 10 MB. Scanned PDFs without a text layer are not supported."
    >
      <Input id={id} name="file" type="file" accept={ACCEPT} required />
    </Field>
  );
}

export function MarkdownField({ id, defaultValue }: { id: string; defaultValue?: string }) {
  return (
    <Field
      label="Article (Markdown)"
      htmlFor={id}
      hint="Headings (#, ##) become sections in citations."
    >
      <Textarea
        id={id}
        name="markdown"
        rows={10}
        required
        defaultValue={defaultValue}
        className="font-mono text-xs"
      />
    </Field>
  );
}
