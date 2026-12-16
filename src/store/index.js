import { createStore } from "./createStore";
import persistence from "./persistence";
import socket from "./socket";
import { analyticsPlugin } from "../utils/analytics";

export { createStore };

export default createStore({
  plugins: [persistence, socket, analyticsPlugin],
});
