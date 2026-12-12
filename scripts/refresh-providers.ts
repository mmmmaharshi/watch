import { Effect, Option } from "effect";
import { PROBE_TIMEOUT_MS } from "../src/lib/provider-probes";
import { PROVIDERS_FILENAME, parseProvidersFile } from "../src/lib/providers";
import type { ProvidersFile } from "../src/lib/providers";
import { fetchProbe, runRefresh } from "../backend/src/refresh";

// Runs on a GitHub runner, not a Worker: vidsrc.domains answers 403 to Worker
// egress. Writes public/providers.json; the app serves it as a static asset.
const FILE_PATH = new URL(`../public/${PROVIDERS_FILENAME}`, import.meta.url);

const readCurrent = Effect.tryPromise(() => Bun.file(FILE_PATH).json()).pipe(
  Effect.map((value) => parseProvidersFile(value)),
  Effect.orElseSucceed(() => Option.none<ProvidersFile>()),
);

const saveFile = (file: ProvidersFile) =>
  Effect.tryPromise(() => Bun.write(FILE_PATH, `${JSON.stringify(file, null, 2)}\n`)).pipe(
    Effect.as(undefined),
  );

const refresh = () =>
  runRefresh({
    probe: fetchProbe(PROBE_TIMEOUT_MS),
    current: readCurrent,
    save: saveFile,
  }).pipe(
    Effect.tap((outcome) =>
      Effect.sync(() => {
        for (const skipped of outcome.skipped) {
          process.stdout.write(`Skip ${skipped}: no signed answer or probe failed.\n`);
        }
        process.stdout.write(
          outcome.written
            ? `Wrote ${outcome.providers} providers.\n`
            : "Directory fetch failed; keeping the current providers.json.\n",
        );
      }),
    ),
    Effect.catchTag("RefreshFailed", (error) =>
      Effect.sync(() => {
        process.stderr.write(`Refresh failed: ${error.reason} (${error.detail}).\n`);
        process.exit(1);
      }),
    ),
  );

if (import.meta.main) {
  await Effect.runPromise(refresh());
}
