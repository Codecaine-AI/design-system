# Effect UI styled component layer

Five styled wrappers over the headless parts of `@effect/ui-kit`, and an `Icon(h, name)` helper over the lucide icon data. `@effect/ui-kit` ships behavior and no styles. These wrappers add the `ds-` classes that [css/components.css](../css/components.css) styles with the shared tokens.

## Use it

```ts
import "@codecaine-ai/design-system/fonts.css"
import "@codecaine-ai/design-system/tokens.css"
import "@codecaine-ai/design-system/layout.css"
import "@codecaine-ai/design-system/components.css"

import { Combobox, Dialog, Icon, Menu, Toast, ToastProvider, Tooltip } from "@codecaine-ai/design-system/effect-ui"
```

The app provides `@effect/ui` and `@effect/ui-kit` 0.0.0-9a74c82 and `effect` 4.1.6, as [templates/effect-ui-app-shell](../templates/effect-ui-app-shell) does. The package itself has no dependencies, so the files ship as `.ts` source for the app's bundler.

## The wrappers

Each wrapper is one Component in `kit/<Name>.ts`. Props are Schemas, so the data stays plain.

| Wrapper | Props | Slots | Events | Owns |
| --- | --- | --- | --- | --- |
| `Dialog` | `open`, `title`, `description?`, `closeLabel?`, `showFooter?` | `body`, `footer` | `RequestedClose` | nothing: the parent owns `open` |
| `Menu` | `label`, `items` (`value`, `label`, `icon?`, `disabled?`, `danger?`), `icon?`, `iconOnly?`, `side?`, `align?` | none | `Picked({ value })` | `open` |
| `Combobox` | `label`, `options` (`value`, `label`, `disabled?`), `value`, `placeholder?`, `emptyText?`, `name?`, `disabled?` | none | `Picked({ value })` | `open`, the typed text |
| `Tooltip` | `label`, `side?`, `pressed?`, `disabled?` | `trigger` (the icon) | `Pressed` | `open` |
| `Toast` | `timeout?`, `limit?`, `closeLabel?` | none: a closure | `Dismissed({ id })` | nothing: the kit provider owns the list |

```ts
Dialog(h, {
  props: { open: model.renameOpen, title: "Rename page", showFooter: true },
  onEmit: { RequestedClose: () => Msg.ClosedRename() },
  slots: { body: NameField(h, {}), footer: h.button.class("ds-shell-button").children("Save") }
})

Menu(h, {
  props: { label: "Page actions", icon: "ellipsis", iconOnly: true, items: [{ value: "delete", label: "Delete", icon: "trash", danger: true }] },
  onEmit: { Picked: ({ value }) => Msg.PickedAction({ value }) }
})

Tooltip(h, {
  props: { label: "Copy link" },
  onEmit: { Pressed: () => Msg.ClickedCopy() },
  slots: { trigger: Icon(h, "copy") }
})
```

`Combobox` starts its text from the picked option's label, and a pick sets the text. A `value` that the parent changes on its own later does not change the text. Give the Combobox a new `key` to start it again.

`Toast` is headless: its consumer's closure runs inside the kit's `ToastProvider`, so a Component drawn there posts to it. Draw the stack with `toast.viewport(h)`:

```ts
Toast(h, { props: {}, view: (toast) => h.div(Editor(h, {}), toast.viewport(h)) })

// In Editor's update:
$.send(ToastProvider, { _tag: "RequestedAdd", toast: { id: "saved", title: "Saved", type: "success" } })
```

`type` is `success`, `error`, `warning`, `info` or `loading`. `RequestedUpdate` and `RequestedClose` change or close a toast by its `id`.

## Icons

`Icon(h, name, { size?, class? })` draws one lucide icon with the markup of lucide-react. `icons.ts` holds the icons it can draw. To add one, add its lucide name to `NAMES` in [scripts/icons.ts](scripts/icons.ts) and run `bun run icons`. A prop that takes an icon uses the `IconName` Schema.

## Markup parity with React

Each wrapper renders the same tags, `ds-` classes and roles as its React counterpart: the Base UI part with the same classes ([test/react/references.tsx](test/react/references.tsx)). Base UI is the React library `@effect/ui-kit` follows. `Icon` renders what lucide-react renders, apart from lucide-react's extra class per deprecated alias name. `test/parity.test.tsx` renders both sides open and compares them, and a React app that styles Base UI the same way gets the same look from `components.css`.

## Check it

From this folder, with no node: run each with `bun --bun`.

```sh
bun run mirror     # the pinned @effect/ui tarballs into .mirror/, then a sha256 check
bun install
bun run check      # icons.ts is current, and tsc
bun run test       # Story and Play tests of each wrapper, and the React parity tests
```

The root suite's `test/effect-ui-kit.test.ts` runs lint:apps over `kit/` as an app's own folder.
