import { Meta } from "..";
import { EngineScrapeResult } from "../engines";
import { amazonPostprocessor } from "./amazon";
import { redditPostprocessor } from "./reddit";
import { youtubePostprocessor } from "./youtube";

export interface Postprocessor {
  name: string;
  shouldRun: (meta: Meta, url: URL, postProcessorsUsed?: string[]) => boolean;
  run: (
    meta: Meta,
    engineResult: EngineScrapeResult,
  ) => Promise<EngineScrapeResult>;
}

// Each site's postprocessor (a site extractor, in Kenward's words) is a file of
// its own in this folder, listed here and in README.md beside it (a test checks
// the two agree).
export const postprocessors: Postprocessor[] = [
  youtubePostprocessor,
  redditPostprocessor,
  amazonPostprocessor,
];
