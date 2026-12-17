/**
 * Whole-game questions many components ask of the same view (every seat,
 * the panels) are answered once per view (#168). Views are replaced, never
 * changed, after every update, so the view object itself is the cache key;
 * a WeakMap lets old views and their answers go.
 */
export function memoByView<V extends object, R>(
  query: (view: V) => R,
): (view: V) => R {
  const answers = new WeakMap<V, R>();
  return (view) => {
    if (answers.has(view)) return answers.get(view) as R;
    const answer = query(view);
    answers.set(view, answer);
    return answer;
  };
}
