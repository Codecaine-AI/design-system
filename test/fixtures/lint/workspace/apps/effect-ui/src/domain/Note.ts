import { Schema } from "effect";

export const Note = Schema.Struct({ id: Schema.String, body: Schema.String });
