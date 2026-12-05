import { plugin } from "bun";
import { compileModule } from "svelte/compiler";

const transpiler = new Bun.Transpiler({ loader: "ts" });

// Exercise the real store code with Svelte's rune transforms in Bun tests.
plugin({
  name: "svelte-stores",
  setup(build) {
    build.onLoad({ filter: /\.svelte\.ts$/ }, async ({ path }) => ({
      contents: compileModule(transpiler.transformSync(await Bun.file(path).text()), {
        filename: path,
        generate: "client",
      }).js.code,
      loader: "js",
    }));
  },
});
