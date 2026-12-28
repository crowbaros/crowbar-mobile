import { registerRootComponent } from "expo";
import { App } from "./src/router/App";

registerRootComponent(
  __DEV__ && process.env.EXPO_PUBLIC_CROWBAR_PREVIEW === "1"
    ? require("./src/preview/Preview").Preview
    : App,
);
