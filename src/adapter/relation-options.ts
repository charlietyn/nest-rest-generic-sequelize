/** How a many-to-many association shows its pivot. */
export interface PivotOptions {
  /** Key of the pivot in the answer (Eloquent `->as()`). Default: `pivot`. */
  as?: string;
  /** Extra pivot columns to return (Eloquent `withPivot`). Default: every one but keys and timestamps. */
  columns?: readonly string[];
}

const registry = new WeakMap<object, Record<string, PivotOptions>>();

/** Declares the pivot of a `@BelongsToMany` association: `@RestPivot({ as: 'product_tags', columns: ['position'] })`. */
export function RestPivot(options: PivotOptions): PropertyDecorator {
  return (target, property) => {
    const { constructor } = target;
    registry.set(constructor, { ...registry.get(constructor), [String(property)]: options });
  };
}

export function pivotOptionsOf(model: object, association: string): PivotOptions {
  for (let current: unknown = model; typeof current === 'function'; current = Object.getPrototypeOf(current)) {
    const options = registry.get(current)?.[association];
    if (options) return options;
  }
  return {};
}
