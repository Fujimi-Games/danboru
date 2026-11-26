/* Without generated types, get() keeps its untyped overloads. */
import { createDanboru } from "@danboru/web-sdk";
const gj = createDanboru();
const n: number = gj.config.get("any_key", 1);
const s: string = gj.config.get("any_key", "a");
const g = gj.config.getKnobGroup("any_feature");
void n; void s; void g?.knobs;
declare const dynamicKey: string;
const d: number = gj.config.get(dynamicKey, 1);
void d;
