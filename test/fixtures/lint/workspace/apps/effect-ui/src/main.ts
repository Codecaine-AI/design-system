import "@codecaine-ai/design-system/fonts.css";
import "./index.css";
import { BrowserHost } from "@effect/ui/html";
import { Layer } from "effect";
import { App } from "./App.ts";

Layer.launch(BrowserHost.mount(App, document.getElementById("root")!));
