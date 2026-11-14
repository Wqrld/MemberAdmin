import { Controller, type Control, type FieldValues } from "react-hook-form"
import { useTranslation } from "react-i18next"
import { Checkbox } from "@/components/ui/checkbox"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { NativeSelect } from "@/components/ui/native-select"
import { Textarea } from "@/components/ui/textarea"

export interface CustomFieldDef {
  key: string
  label: string
  type: string
  options: string[]
  required: boolean
}

/**
 * One custom-field input, controlled by react-hook-form under
 * `customFields.<key>`. Values are held as the API wants them: numbers as
 * strings until submit (so typing "1." works), booleans, string arrays.
 */
export function CustomFieldInput({
  field,
  control,
  idPrefix,
  error,
}: {
  field: CustomFieldDef
  control: Control<FieldValues>
  idPrefix: string
  error?: string | undefined
}) {
  const { t } = useTranslation("join")
  const id = `${idPrefix}-${field.key}`
  const name = `customFields.${field.key}`
  const label = field.required ? field.label : `${field.label} ${t("optional")}`

  return (
    <Field data-invalid={!!error}>
      <Controller
        control={control}
        name={name}
        render={({ field: f }) => {
          if (field.type === "BOOLEAN") {
            return (
              <div className="flex min-h-11 items-center gap-3">
                <Checkbox
                  id={id}
                  checked={f.value === true}
                  onCheckedChange={(checked) => f.onChange(checked === true)}
                />
                <Label htmlFor={id}>{label}</Label>
              </div>
            )
          }
          if (field.type === "MULTI_SELECT") {
            const selected = Array.isArray(f.value) ? (f.value as string[]) : []
            return (
              <fieldset className="flex flex-col gap-1">
                <legend className="mb-1 text-sm font-medium">{label}</legend>
                {field.options.map((option) => (
                  <div
                    key={option}
                    className="flex min-h-11 items-center gap-3"
                  >
                    <Checkbox
                      id={`${id}-${option}`}
                      checked={selected.includes(option)}
                      onCheckedChange={(checked) =>
                        f.onChange(
                          checked
                            ? [...selected, option]
                            : selected.filter((value) => value !== option)
                        )
                      }
                    />
                    <Label htmlFor={`${id}-${option}`}>{option}</Label>
                  </div>
                ))}
              </fieldset>
            )
          }
          return (
            <>
              <FieldLabel htmlFor={id}>{label}</FieldLabel>
              {field.type === "SELECT" ? (
                <NativeSelect
                  id={id}
                  value={(f.value as string | undefined) ?? ""}
                  onChange={f.onChange}
                  onBlur={f.onBlur}
                >
                  <option value="">{t("choose")}</option>
                  {field.options.map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))}
                </NativeSelect>
              ) : field.type === "TEXTAREA" ? (
                <Textarea
                  id={id}
                  value={(f.value as string | undefined) ?? ""}
                  onChange={f.onChange}
                  onBlur={f.onBlur}
                />
              ) : (
                <Input
                  id={id}
                  type={
                    field.type === "NUMBER"
                      ? "number"
                      : field.type === "DATE"
                        ? "date"
                        : "text"
                  }
                  inputMode={field.type === "NUMBER" ? "decimal" : undefined}
                  step={field.type === "NUMBER" ? "any" : undefined}
                  value={(f.value as string | undefined) ?? ""}
                  onChange={f.onChange}
                  onBlur={f.onBlur}
                />
              )}
            </>
          )
        }}
      />
      {error ? <FieldError>{error}</FieldError> : null}
    </Field>
  )
}
