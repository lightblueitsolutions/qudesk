import { Field, TextInput } from "@/components/ui/field";
import { namesOf, type Names } from "@/lib/people/names";

/** First, last and preferred name (v8.1 §7.2), in the user sheet and in My profile. */
export function NameFields({ of, error }: { of: Names | null; error?: { field?: string; error?: string } }) {
  const { first, last, preferred } = of ? namesOf(of) : { first: "", last: "", preferred: "" };
  const wrong = (field: string) => (error?.field === field ? error.error : undefined);
  return (
    <>
      <Field label="First name" error={wrong("first_name")}><TextInput name="first_name" defaultValue={first} required maxLength={50} autoComplete="off" /></Field>
      <Field label="Last name (optional)" error={wrong("last_name")}><TextInput name="last_name" defaultValue={last} maxLength={50} autoComplete="off" /></Field>
      <Field label="Preferred name (optional)" help="What colleagues say. Shown on every screen." error={wrong("preferred_name")}>
        <TextInput name="preferred_name" defaultValue={preferred} maxLength={30} autoComplete="off" />
      </Field>
    </>
  );
}
