/**
 * The React counterparts of the Effect UI wrappers: Base UI parts (the
 * React library @effect/ui-kit follows) with the same ds- classes, and
 * lucide-react icons. A React app that styles Base UI this way gets the
 * same markup, so css/components.css styles both stacks. parity.test.tsx
 * renders each one beside its wrapper and compares them.
 */
import { Combobox } from "@base-ui/react/combobox"
import { Dialog } from "@base-ui/react/dialog"
import { Menu } from "@base-ui/react/menu"
import { Toast } from "@base-ui/react/toast"
import { Tooltip } from "@base-ui/react/tooltip"
import { Check, ChevronDown, ChevronsUpDown, Copy, Ellipsis, Pencil, Trash, X } from "lucide-react"
import type { ReactNode } from "react"

export const DialogReference = (p: {
  title: string
  description?: string
  closeLabel?: string
  body: ReactNode
  footer?: ReactNode
}) => (
  <Dialog.Root open>
    <Dialog.Portal>
      <Dialog.Backdrop className="ds-dialog-backdrop" />
      <Dialog.Viewport className="ds-dialog-viewport">
        <Dialog.Popup className="ds-dialog-popup">
          <div className="ds-dialog-header">
            <Dialog.Title className="ds-dialog-title">{p.title}</Dialog.Title>
            <Dialog.Close className="ds-shell-icon-button" aria-label={p.closeLabel ?? "Close"}>
              <X />
            </Dialog.Close>
          </div>
          {p.description !== undefined && (
            <Dialog.Description className="ds-dialog-description">{p.description}</Dialog.Description>
          )}
          <div className="ds-dialog-body">{p.body}</div>
          {p.footer !== undefined && <div className="ds-dialog-footer">{p.footer}</div>}
        </Dialog.Popup>
      </Dialog.Viewport>
    </Dialog.Portal>
  </Dialog.Root>
)

export const TooltipReference = (p: { label: string; children: ReactNode }) => (
  <span className="ds-tooltip">
    <Tooltip.Root open>
      <Tooltip.Trigger className="ds-shell-icon-button" aria-label={p.label}>
        {p.children}
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Positioner className="ds-tooltip-positioner" side="top" sideOffset={6}>
          <Tooltip.Popup className="ds-tooltip-popup">{p.label}</Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  </span>
)

const menuIcons = { pencil: Pencil, copy: Copy, trash: Trash, ellipsis: Ellipsis } as const

export interface MenuReferenceItem {
  readonly value: string
  readonly label: string
  readonly icon?: keyof typeof menuIcons
  readonly disabled?: boolean
  readonly danger?: boolean
}

export const MenuReference = (p: {
  label: string
  items: ReadonlyArray<MenuReferenceItem>
  icon?: keyof typeof menuIcons
  iconOnly?: boolean
}) => {
  const onlyIcon = p.iconOnly === true && p.icon !== undefined
  const TriggerIcon = p.icon === undefined ? undefined : menuIcons[p.icon]
  return (
    <span className="ds-menu">
      <Menu.Root open>
        <Menu.Trigger
          className={onlyIcon ? "ds-shell-icon-button" : "ds-shell-button"}
          aria-label={onlyIcon ? p.label : undefined}
        >
          {TriggerIcon && <TriggerIcon />}
          {!onlyIcon && p.label}
          {!onlyIcon && <ChevronDown className="ds-menu-chevron" />}
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Positioner className="ds-menu-positioner" side="bottom" align="start" sideOffset={4}>
            <Menu.Popup className="ds-menu-popup">
              {p.items.map((item) => {
                const ItemIcon = item.icon === undefined ? undefined : menuIcons[item.icon]
                return (
                  <Menu.Item
                    key={item.value}
                    className="ds-menu-item"
                    data-danger={item.danger === true ? "" : undefined}
                    disabled={item.disabled === true}
                  >
                    {ItemIcon && <ItemIcon />}
                    {item.label}
                  </Menu.Item>
                )
              })}
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
    </span>
  )
}

export interface ComboboxReferenceOption {
  readonly value: string
  readonly label: string
}

export const ComboboxReference = (p: {
  label: string
  options: ReadonlyArray<ComboboxReferenceOption>
  value: ComboboxReferenceOption | null
  emptyText?: string
}) => (
  <Combobox.Root open items={p.options} value={p.value} itemToStringLabel={(option) => option.label}>
    <div className="ds-combobox">
      <Combobox.Label className="ds-combobox-label">{p.label}</Combobox.Label>
      <Combobox.InputGroup className="ds-combobox-input-group">
        <Combobox.Input className="ds-combobox-input" />
        <Combobox.Trigger className="ds-combobox-trigger">
          <Combobox.Icon className="ds-combobox-icon">
            <ChevronsUpDown />
          </Combobox.Icon>
        </Combobox.Trigger>
      </Combobox.InputGroup>
      <Combobox.Portal>
        <Combobox.Positioner className="ds-combobox-positioner" sideOffset={4}>
          <Combobox.Popup className="ds-combobox-popup">
            <Combobox.Empty className="ds-combobox-empty">{p.emptyText ?? "No matches"}</Combobox.Empty>
            <Combobox.List className="ds-combobox-list">
              {(option: ComboboxReferenceOption) => (
                <Combobox.Item key={option.value} className="ds-combobox-item" value={option}>
                  <span className="ds-combobox-item-label">{option.label}</span>
                  <Combobox.ItemIndicator className="ds-combobox-item-indicator">
                    <Check />
                  </Combobox.ItemIndicator>
                </Combobox.Item>
              )}
            </Combobox.List>
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </div>
  </Combobox.Root>
)

const ToastList = (p: { closeLabel?: string }) => {
  const { toasts } = Toast.useToastManager()
  return (
    <Toast.Portal>
      <Toast.Viewport className="ds-toast-viewport">
        {toasts.map((toast) => (
          <Toast.Root key={toast.id} toast={toast} className="ds-toast">
            <Toast.Content className="ds-toast-content">
              {toast.title !== undefined && <Toast.Title className="ds-toast-title" />}
              {toast.description !== undefined && <Toast.Description className="ds-toast-description" />}
            </Toast.Content>
            <Toast.Close className="ds-shell-icon-button" aria-label={p.closeLabel ?? "Dismiss"}>
              <X />
            </Toast.Close>
          </Toast.Root>
        ))}
      </Toast.Viewport>
    </Toast.Portal>
  )
}

export const ToastReference = (p: { manager: ReturnType<typeof Toast.createToastManager> }) => (
  <Toast.Provider toastManager={p.manager}>
    <ToastList />
  </Toast.Provider>
)
