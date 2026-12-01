import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";

export const AppShellMessage = UiSchema.TaggedEnum({ ClickedToggle: {} });

/** The shell, as templates/effect-ui-app-shell writes it: ds-* classes on `h` builders. */
export const AppShell = Html.component({
  name: "AppShell",
  props: Schema.Struct({ title: Schema.String }),
  model: Schema.Struct({ open: Schema.Boolean }),
  message: AppShellMessage,
  slots: ["main"],
}).make({
  init: () => ({ open: true }),
  update: ($) => ({ open: !$.model.open }),
  view: (h, model) =>
    h.div.class("ds-shell", !model.open && "is-collapsed").children(
      h.aside.class(Html.classNames("ds-sidebar")).children(
        h.button.attr("class", "ds-sidebar-toggle").attr("type", "button").on("click", AppShellMessage.ClickedToggle()).children(),
      ),
      h.div.class("ds-workspace").children(
        h.header.class("ds-topbar").children(h.props.title),
        h.main.class("ds-main").children(h.slots.main),
      ),
    ),
});
