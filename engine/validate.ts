/**
 * A small, dependency-free validator toolkit for untrusted input (commands
 * from clients). Each validator checks an `unknown` and returns either the
 * typed value or an error message. Validators infer their TypeScript type,
 * and that type is invariant, so a validator can stand in for a command type
 * only if it produces exactly that type: see `CommandSpec` in core.ts.
 *
 * Objects reject unknown keys, and nothing accepts a `__proto__` key, so a
 * validated value can't pollute anything when handlers copy it into state.
 * Values are rebuilt, not passed through: the output holds only what was
 * checked.
 */

export type Failure = {
  ok: false;
  /** `path: reason`, or just the reason for the top level. */
  error: string;
  path: string;
  reason: string;
};
export type Result<T> = { ok: true; value: T } | Failure;

export interface Validator<T> {
  (input: unknown): Result<T>;
  /** Phantom marker (never set) that makes `Validator<T>` invariant in T. */
  readonly __type?: (value: T) => T;
}

/** Any validator, whatever it produces (for constraints). */
export interface AnyValidator {
  (input: unknown): Result<unknown>;
  readonly __type?: unknown;
}

/** The type a validator produces. */
export type Infer<V> = V extends Validator<infer T> ? T : never;

/** A validator for an object field that may be left out. */
export interface OptionalValidator<T> extends Validator<T | undefined> {
  readonly optional: true;
}

const ok = <T>(value: T): Result<T> => ({ ok: true, value });
const fail = (reason: string, path = ""): Failure => ({
  ok: false,
  error: path ? `${path}: ${reason}` : reason,
  path,
  reason,
});

/** The same failure, one level further out (`roles.s1: ...`). */
const at = (segment: string, failure: Failure): Failure =>
  fail(
    failure.reason,
    !failure.path
      ? segment
      : failure.path.startsWith("[")
        ? `${segment}${failure.path}`
        : `${segment}.${failure.path}`,
  );

const make = <T>(fn: (input: unknown) => Result<T>): Validator<T> => fn;

/** A key a record or object must never carry. */
export const FORBIDDEN_KEYS: readonly string[] = ["__proto__"];

/** Any non-null object that isn't an array (a parsed JSON object). */
export const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** An object literal: `isObject`, with no prototype but Object's (or none). */
const isPlainObject = (v: unknown): v is Record<string, unknown> => {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
};

// ------------------------------------------------------------- primitives

export interface StringOptions {
  max: number;
  min?: number;
  pattern?: RegExp;
  /** Values the pattern allows that must still be refused. */
  forbid?: readonly string[];
}

export function string({
  max,
  min = 0,
  pattern,
  forbid = [],
}: StringOptions): Validator<string> {
  return make((input) => {
    if (typeof input !== "string") return fail("must be a string");
    if (input.length < min) return fail(`must be at least ${min} characters`);
    if (input.length > max) return fail(`must be at most ${max} characters`);
    if (pattern && !pattern.test(input)) return fail("has invalid characters");
    if (forbid.includes(input)) return fail("is not allowed");
    return ok(input);
  });
}

export function integer({
  min,
  max,
}: {
  min: number;
  max: number;
}): Validator<number> {
  return make((input) => {
    if (typeof input !== "number" || !Number.isInteger(input)) {
      return fail("must be an integer");
    }
    if (input < min || input > max) {
      return fail(`must be from ${min} to ${max}`);
    }
    return ok(input);
  });
}

export const boolean: Validator<boolean> = make((input) =>
  typeof input === "boolean" ? ok(input) : fail("must be true or false"),
);

type Primitive = string | number | boolean | null;

/** Exactly one of the given values. */
export function literal<const T extends readonly Primitive[]>(
  ...values: T
): Validator<T[number]> {
  const list = values.map((v) => JSON.stringify(v)).join(", ");
  return make((input) =>
    values.includes(input as Primitive)
      ? ok(input as T[number])
      : fail(
          values.length === 1 ? `must be ${list}` : `must be one of ${list}`,
        ),
  );
}

// ------------------------------------------------------------ modifiers

export function nullable<T>(inner: Validator<T>): Validator<T | null> {
  return make((input) => (input === null ? ok(null) : inner(input)));
}

/** An object field that may be missing (or undefined). */
export function optional<T>(inner: Validator<T>): OptionalValidator<T> {
  const v = make<T | undefined>((input) =>
    input === undefined ? ok(undefined) : inner(input),
  );
  return Object.assign(v, { optional: true as const });
}

/** The first alternative that accepts the input. */
export function union<const V extends readonly AnyValidator[]>(
  ...alternatives: V
): Validator<Infer<V[number]>> {
  return make((input) => {
    const errors: string[] = [];
    for (const alternative of alternatives) {
      const result = alternative(input);
      if (result.ok) return result as Result<Infer<V[number]>>;
      errors.push(result.error);
    }
    return fail([...new Set(errors)].join(", or "));
  });
}

/** Add a check the type can't express; `check` returns an error or nothing. */
export function refine<T>(
  inner: Validator<T>,
  check: (value: T) => string | undefined,
): Validator<T> {
  return make((input) => {
    const result = inner(input);
    if (!result.ok) return result;
    const error = check(result.value);
    return error ? fail(error) : result;
  });
}

/** Wrap a hand-written check as a validator of type T. */
export const custom = <T>(fn: (input: unknown) => Result<T>): Validator<T> =>
  make(fn);
export { ok as valid, fail as invalid };

// ------------------------------------------------------------ containers

export function array<T>(
  item: Validator<T>,
  { max }: { max: number },
): Validator<T[]> {
  return make((input) => {
    if (!Array.isArray(input)) return fail("must be a list");
    if (input.length > max) return fail(`must have at most ${max} items`);
    const out: T[] = [];
    for (let i = 0; i < input.length; i++) {
      const result = item(input[i]);
      if (!result.ok) return at(`[${i}]`, result);
      out.push(result.value);
    }
    return ok(out);
  });
}

/** A plain object used as a map, e.g. seat id -> role id. */
export function record<K extends string, T>(
  key: Validator<K>,
  value: Validator<T>,
  { maxKeys }: { maxKeys: number },
): Validator<Record<K, T>> {
  return make((input) => {
    if (!isPlainObject(input)) return fail("must be an object");
    const keys = Object.keys(input);
    if (keys.length > maxKeys) return fail(`must have at most ${maxKeys} keys`);
    if (Object.getOwnPropertySymbols(input).length) {
      return fail("must not have symbol keys");
    }
    const out = {} as Record<K, T>;
    for (const k of keys) {
      if (FORBIDDEN_KEYS.includes(k)) return fail(`key ${k} is not allowed`);
      const keyResult = key(k);
      if (!keyResult.ok) return fail(`key ${clip(k)} ${keyResult.reason}`);
      const result = value(input[k]);
      if (!result.ok) return at(clip(k), result);
      // FORBIDDEN_KEYS are refused above, so plain assignment is safe
      out[keyResult.value] = result.value;
    }
    return ok(out);
  });
}

export type Shape = Record<string, AnyValidator>;
type OptionalKeys<S extends Shape> = {
  [K in keyof S]: S[K] extends { readonly optional: true } ? K : never;
}[keyof S];
type Simplify<T> = { [K in keyof T]: T[K] };
export type ObjectOf<S extends Shape> = Simplify<
  { [K in Exclude<keyof S, OptionalKeys<S>>]: Infer<S[K]> } & {
    [K in OptionalKeys<S>]?: Exclude<Infer<S[K]>, undefined>;
  }
>;

/** An object with exactly these fields. Unknown keys are rejected. */
export function object<const S extends Shape>(
  shape: S,
): Validator<ObjectOf<S>> {
  const fields = Object.keys(shape);
  return make((input) => {
    if (!isPlainObject(input)) return fail("must be an object");
    if (Object.getOwnPropertySymbols(input).length) {
      return fail("must not have symbol keys");
    }
    for (const k of Object.keys(input)) {
      if (!Object.hasOwn(shape, k)) return fail(`unknown field ${clip(k)}`);
    }
    const out: Record<string, unknown> = {};
    for (const k of fields) {
      const value = Object.hasOwn(input, k) ? input[k] : undefined;
      const result = shape[k](value);
      if (!result.ok) {
        return value === undefined ? fail("is required", k) : at(k, result);
      }
      if (result.value !== undefined) out[k] = result.value;
    }
    return ok(out as ObjectOf<S>);
  });
}

// ---------------------------------------------------------------- JSON

/**
 * Any plain JSON value (for data the engine passes through, such as a custom
 * script's extra fields): no `__proto__` keys, finite numbers only, and at
 * most `maxDepth` levels of nesting. Size is the caller's concern.
 */
export function json({ maxDepth }: { maxDepth: number }): Validator<unknown> {
  const check = (v: unknown, depth: number): unknown => {
    if (v === null || typeof v === "string" || typeof v === "boolean") return v;
    if (typeof v === "number") {
      if (!Number.isFinite(v)) throw new Error("must be a finite number");
      return v;
    }
    if (depth >= maxDepth) throw new Error(`is nested too deeply`);
    if (Array.isArray(v)) return v.map((item) => check(item, depth + 1));
    if (!isPlainObject(v)) throw new Error("must be plain JSON");
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v)) {
      if (FORBIDDEN_KEYS.includes(k))
        throw new Error(`key ${k} is not allowed`);
      out[k] = check(v[k], depth + 1);
    }
    return out;
  };
  return make((input) => {
    try {
      return ok(check(input, 0));
    } catch (e) {
      return fail((e as Error).message);
    }
  });
}

/** Keep error messages short whatever a client sends as a key. */
const clip = (s: string) => (s.length > 32 ? `${s.slice(0, 32)}...` : s);

// ------------------------------------------------------- type equality

/** True only if A and B are the same type (for compile-time checks). */
export type Equal<A, B> =
  (<X>() => X extends A ? 1 : 2) extends <X>() => X extends B ? 1 : 2
    ? true
    : false;
