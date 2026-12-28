"use client";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import type { z } from "zod";
import { Button } from "@/components/ui/button";
import { Field, Input, PasswordInput } from "@/components/ui/field";
import { api, ApiError } from "@/lib/api";
import { signInInput, signUpInput } from "@/shared/account";
import { BRAND } from "@/shared/brand";

type Values = z.input<typeof signUpInput>;

export function AuthForm({ mode }: { mode: "sign-in" | "sign-up" }) {
  const router = useRouter();
  const creating = mode === "sign-up";
  const form = useForm<Values>({
    resolver: zodResolver(creating ? signUpInput : (signInInput as unknown as typeof signUpInput)),
    defaultValues: { name: "", email: "", password: "" },
  });
  const { errors } = form.formState;
  const submit = useMutation({
    mutationFn: (values: Values) => api(`/auth/${mode}`, { body: values }),
    onSuccess: () => { router.replace("/connections"); router.refresh(); },
    onError: (e) => {
      if (e instanceof ApiError) for (const [name, message] of Object.entries(e.detail.fields ?? {})) form.setError(name as keyof Values, { message });
    },
  });
  return (
    <div className="w-full max-w-sm">
      <h1 className="text-2xl font-semibold tracking-tight">{creating ? "Create your account" : `Sign in to ${BRAND.name}`}</h1>
      <p className="mt-1.5 text-base text-ink-2">{creating ? "Your connections are encrypted and only visible to you." : "Pick up where you left off."}</p>
      <form noValidate className="mt-7 flex flex-col gap-4" onSubmit={form.handleSubmit((v) => submit.mutate(v))}>
        {creating && (
          <Field label="Name" error={errors.name?.message}>{(p) => <Input {...p} {...form.register("name")} autoComplete="name" autoFocus className="h-10" />}</Field>
        )}
        <Field label="Email" error={errors.email?.message}>{(p) => <Input {...p} {...form.register("email")} type="email" autoComplete="email" autoFocus={!creating} className="h-10" />}</Field>
        <Field label="Password" error={errors.password?.message} hint={creating ? "At least 10 characters." : undefined}>
          {(p) => <PasswordInput {...p} {...form.register("password")} autoComplete={creating ? "new-password" : "current-password"} className="h-10" />}
        </Field>
        {submit.isError && <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">{submit.error.message}</p>}
        <Button type="submit" variant="primary" size="lg" loading={submit.isPending || submit.isSuccess} className="mt-1">{creating ? "Create account" : "Sign in"}</Button>
      </form>
      <p className="mt-6 text-sm text-ink-2">
        {creating ? "Already have an account? " : "New here? "}
        <Link href={creating ? "/sign-in" : "/sign-up"} className="font-medium text-ink underline decoration-line-strong underline-offset-4 hover:decoration-ink">{creating ? "Sign in" : "Create an account"}</Link>
      </p>
    </div>
  );
}
