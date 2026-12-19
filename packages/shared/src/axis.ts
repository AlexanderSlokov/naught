import { z } from "zod";

/**
 * The software supply chain axes of decay. Every axis asks the same question:
 * what was declared, what is observed, and how far apart are they.
 *
 * Earlier operational axes (`placement`, `config`, `credentials`) are
 * superseded per ADR 0009 so Naught focuses on software supply chain decay.
 */
export const Axis = z.enum(["deps", "image"]);
export type Axis = z.infer<typeof Axis>;
