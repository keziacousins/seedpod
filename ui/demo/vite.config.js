import { mergeConfig } from "vite";
import base from "../vite.config.js";
import { demoApi } from "./plugin.js";

// The UI with a made-up API (`npm run demo`). `vite build` never reads this file.
// Before a developer's own `.env`, which may name a real server.
process.env.VITE_API_URL = "";

export default mergeConfig(base, { plugins: [demoApi()] });
