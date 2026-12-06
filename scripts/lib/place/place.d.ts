/** The attributes that name an element to a screen-capture tool. Spread them into `.attrs(...)`. */
export type PlaceAttrs = { readonly id?: string; readonly role?: "group" };

/** A stored record: its kind, such as "session", and its key. */
export type PlaceRecord = { readonly kind: string; readonly id: string };

/** One id in a rendered DOM that a screen-capture tool cannot use. */
export type PlaceIdProblem = {
  readonly id: string;
  /**
   * `refused`: the id has a place kind but Annotator refuses it, which stops its climb.
   * `referenced`: an id reference (`for`, `list`, `form`, `headers`, `aria-labelledby` and the other
   *   IDREF attributes) points at an id of the place shape.
   */
  readonly reason: "refused" | "referenced";
  readonly message: string;
};

/**
 * `{ id: "<kind>:<value>" }`, such as `{ id: "session:ses_0042…" }`, for the element that shows one record.
 *
 * - `kind` is one stable noun for the record, in lowercase ASCII words joined by single hyphens.
 * - It gives `{}` for an id the tool would not read as it is: an empty value, any white space,
 *   more than 200 characters, a URL query or login, a key shape such as `sk-…`, or the kinds
 *   `doc` and `block`, which the docs viewer owns.
 * - Pass `role` "group" only on a plain `div` or `span` that the accessibility tree can drop.
 */
export declare function placeAttrs(kind: string, value: string, role?: "group"): PlaceAttrs;

/** `placeAttrs(record.kind, record.id, role)`. */
export declare function placeOf(record: PlaceRecord, role?: "group"): PlaceAttrs;

/** An Effect UI test element, such as `play.root.container`: its attributes and its child nodes. */
export type PlaceTestElement = {
  readonly attrs: Readonly<Record<string, string>>;
  readonly children: ReadonlyArray<unknown>;
};

/**
 * Every place-shaped id that a screen-capture tool refuses, and every id reference (`for`, `list`,
 * `aria-labelledby` and the rest) to a place-shaped id, in `root` and everything under it: a DOM node, or an Effect UI test element
 * such as `play.root.container`. One place id on two elements is allowed.
 * It throws on an HTML string: parse it into a DOM first.
 * A test asserts `expect(checkPlaceIds(play.root.container)).toEqual([])`.
 */
export declare function checkPlaceIds(root: ParentNode | PlaceTestElement): ReadonlyArray<PlaceIdProblem>;
