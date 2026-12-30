import { useForm } from '@tanstack/react-form';
import * as v from 'valibot';
import { useFormMessages } from '@/shared/form';
import { FormTextField } from '@/shared/form-text-field';

declare const brand: unique symbol;
type Branded = string & { [brand]: 1 };
interface Values {
  color: 'blue' | 'mint'; count: number; note: string | null; maybe?: string; code: Branded;
  address: { city: string }; items: { title: string }[]; name: string; email: string;
}
declare const defaultValues: Values;
const loginLike = v.object({ email: v.string(), password: v.string() });
const projectLike = v.object({ name: v.string(), color: v.string() });

export function Probe() {
  const form = useForm({ defaultValues });
  const loginMessages = useFormMessages(loginLike, () => ({ email: 'e', password: 'p' }));
  const projectMessages = useFormMessages(projectLike, () => ({ name: 'n' }));
  const forgotten = useFormMessages(projectLike, () => ({ color: 'n' }));
  return (
    <>
      <form.Field name="name">{(field) => <FormTextField field={field} messages={projectMessages} label="OK_same" />}</form.Field>
      <form.Field name="name">{(field) => <FormTextField field={field} messages={forgotten} label="FORGOTTEN_key" />}</form.Field>
      <form.Field name="name">{(field) => <FormTextField field={field} messages={loginMessages} label="OTHER_form_no_overlap" />}</form.Field>
      <form.Field name="email">{(field) => <FormTextField field={field} messages={loginMessages} label="OTHER_form_overlap" />}</form.Field>
      <form.Field name="name">{(field) => <FormTextField field={field} messages={{}} label="EMPTY" />}</form.Field>
      <form.Field name="color">{(field) => <FormTextField field={field} messages={projectMessages} label="COLOR" />}</form.Field>
      <form.Field name="count">{(field) => <FormTextField field={field} messages={{ count: 'x' }} label="NUMBER" />}</form.Field>
      <form.Field name="note">{(field) => <FormTextField field={field} messages={{ note: 'x' }} label="NULLABLE" />}</form.Field>
      <form.Field name="maybe">{(field) => <FormTextField field={field} messages={{ maybe: 'x' }} label="OPTIONAL" />}</form.Field>
      <form.Field name="code">{(field) => <FormTextField field={field} messages={{ code: 'x' }} label="BRANDED" />}</form.Field>
      <form.Field name="address.city">{(field) => <FormTextField field={field} messages={projectMessages} label="NESTED" />}</form.Field>
      <form.Field name="items[0].title">{(field) => <FormTextField field={field} messages={projectMessages} label="ARRAY" />}</form.Field>
      <form.Field name="name">{(field) => <FormTextField field={field} messages={projectMessages} value="x" label="EXTRA_value" />}</form.Field>
    </>
  );
}
