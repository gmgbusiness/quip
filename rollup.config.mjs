import { nodeResolve } from "@rollup/plugin-node-resolve";

export default {
  input: "pb_public/js/material.js",
  output: {
    file: "pb_public/js/material-bundle.js",
    format: "es",
  },
  plugins: [nodeResolve()],
};
