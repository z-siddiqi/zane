import { createRouter } from "sv-router";
import Landing from "./routes/Landing.svelte";
import Login from "./routes/Login.svelte";
import Register from "./routes/Register.svelte";
import Home from "./routes/Home.svelte";
import Chat from "./routes/Chat.svelte";
import Trace from "./routes/Trace.svelte";
import Settings from "./routes/Settings.svelte";
import Tools from "./routes/Tools.svelte";
import Tasks from "./routes/Tasks.svelte";
import Device from "./routes/Device.svelte";

export const { navigate, route } = createRouter({
  "/": Landing,
  "/login": Login,
  "/register": Register,
  "/app": Home,
  "/thread/:id": Chat,
  "/thread/:id/trace": Trace,
  "/settings": Settings,
  "/tools": Tools,
  "/tasks/:path": Tasks,
  "/device": Device,
  // Old links (/inbox, /sessions) and unknown paths show Home.
  "*": Home,
});
