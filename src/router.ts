import { createRouter } from "sv-router";

import Landing from "./routes/Landing.svelte";
import Auth from "./routes/Auth.svelte";
import Home from "./routes/Home.svelte";
import Chat from "./routes/Chat.svelte";
import Settings from "./routes/Settings.svelte";
import Tools from "./routes/Tools.svelte";
import Tasks from "./routes/Tasks.svelte";
import Device from "./routes/Device.svelte";

export const { navigate, route } = createRouter({
  "/": Landing,
  "/login": Auth,
  "/register": Auth,
  "/app": Home,
  "/thread/:id": Chat,
  "/settings": Settings,
  "/tools": Tools,
  "/tasks/:path": Tasks,
  "/device": Device,
  // Old links (/inbox, /sessions) and unknown paths show Home.
  "*": Home,
});
