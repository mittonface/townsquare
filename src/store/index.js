import { createStore } from "./createStore";
import persistence from "./persistence";
import socket from "./socket";

export { createStore };

export default createStore({ plugins: [persistence, socket] });
