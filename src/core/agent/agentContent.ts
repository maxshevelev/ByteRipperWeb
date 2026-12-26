import type { CancelSignal } from "@/core/agent/agentTool";
import type { Json } from "@/core/agent/json";

/**
 * What a server offers besides its tools: *prompts*, texts a person starts a session with, which a
 * client shows as commands (Claude Code: `/mcp__<server>__<name>`); and *resources*, documents a
 * model reads by their URI. The shell's agent service serves the review kit this way — the roles
 * as prompts, the review rules as resources — so an agent on a PC with no checkout reads the rules
 * of the server it works on.
 *
 * Unlike the tools, what is offered may change while the app runs: the kit comes from the analysis
 * server, and is there only once the app has fetched it. So the lists are asked for at each
 * request, and a server with no content declares neither capability.
 *
 * @upstream Packages/AgentKit/Sources/AgentKit/AgentContent.swift#AgentContent
 * @upstream-differs each question takes the request's signal: a client's cancel and its going end
 * a read of the analysis server under way, as they end a tool's
 */
export interface AgentContent {
  /** @upstream Packages/AgentKit/Sources/AgentKit/AgentContent.swift#AgentContent.prompts */
  prompts(signal?: CancelSignal): Promise<readonly AgentPrompt[]>;
  /**
   * The prompt's text, with its arguments put in. Throws `AgentToolError` for a prompt that is not
   * offered, which goes to the client as a protocol error.
   *
   * @upstream Packages/AgentKit/Sources/AgentKit/AgentContent.swift#AgentContent.prompt
   */
  prompt(
    name: string,
    args: Readonly<Record<string, string>>,
    signal?: CancelSignal
  ): Promise<AgentPromptText>;
  /** @upstream Packages/AgentKit/Sources/AgentKit/AgentContent.swift#AgentContent.resources */
  resources(signal?: CancelSignal): Promise<readonly AgentResource[]>;
  /**
   * Throws `AgentToolError` for a URI that is not offered.
   *
   * @upstream Packages/AgentKit/Sources/AgentKit/AgentContent.swift#AgentContent.resource
   */
  resource(uri: string, signal?: CancelSignal): Promise<AgentResourceText>;
}

/**
 * A prompt as `prompts/list` gives it.
 *
 * @upstream Packages/AgentKit/Sources/AgentKit/AgentContent.swift#AgentPrompt
 * @upstream Packages/AgentKit/Sources/AgentKit/AgentContent.swift#AgentPrompt.init
 * @upstream Packages/AgentKit/Sources/AgentKit/AgentContent.swift#AgentPrompt.title
 * @upstream Packages/AgentKit/Sources/AgentKit/AgentContent.swift#AgentPrompt.description
 * @upstream Packages/AgentKit/Sources/AgentKit/AgentContent.swift#AgentPrompt.arguments
 */
export interface AgentPrompt {
  /**
   * Letters, digits, `_` and `-`: a client makes a command of it.
   *
   * @upstream Packages/AgentKit/Sources/AgentKit/AgentContent.swift#AgentPrompt.name
   */
  readonly name: string;
  readonly title?: string | undefined;
  readonly description: string;
  readonly arguments?: readonly AgentPromptArgument[] | undefined;
}

/**
 * @upstream Packages/AgentKit/Sources/AgentKit/AgentContent.swift#AgentPrompt.Argument
 * @upstream Packages/AgentKit/Sources/AgentKit/AgentContent.swift#AgentPrompt.Argument.init
 * @upstream Packages/AgentKit/Sources/AgentKit/AgentContent.swift#AgentPrompt.Argument.name
 * @upstream Packages/AgentKit/Sources/AgentKit/AgentContent.swift#AgentPrompt.Argument.description
 * @upstream Packages/AgentKit/Sources/AgentKit/AgentContent.swift#AgentPrompt.Argument.required
 */
export interface AgentPromptArgument {
  readonly name: string;
  readonly description: string;
  readonly required?: boolean | undefined;
}

/** @upstream Packages/AgentKit/Sources/AgentKit/AgentContent.swift#AgentPrompt.listing */
export function promptListing(prompt: AgentPrompt): Json {
  const members: { [key: string]: Json } = {
    name: prompt.name,
    description: prompt.description,
  };
  if (prompt.title !== undefined) members.title = prompt.title;
  const args = prompt.arguments ?? [];
  if (args.length > 0) {
    members.arguments = args.map((one) => ({
      name: one.name,
      description: one.description,
      required: one.required ?? false,
    }));
  }
  return members;
}

/**
 * A prompt's text: one user message, which the client puts into the session as if the person had
 * typed it.
 *
 * @upstream Packages/AgentKit/Sources/AgentKit/AgentContent.swift#AgentPromptText
 * @upstream Packages/AgentKit/Sources/AgentKit/AgentContent.swift#AgentPromptText.init
 * @upstream Packages/AgentKit/Sources/AgentKit/AgentContent.swift#AgentPromptText.description
 * @upstream Packages/AgentKit/Sources/AgentKit/AgentContent.swift#AgentPromptText.text
 */
export interface AgentPromptText {
  readonly description?: string | undefined;
  readonly text: string;
}

/** @upstream Packages/AgentKit/Sources/AgentKit/AgentContent.swift#AgentPromptText.json */
export function promptTextJson(prompt: AgentPromptText): { [key: string]: Json } {
  const members: { [key: string]: Json } = {
    messages: [{ role: "user", content: { type: "text", text: prompt.text } }],
  };
  if (prompt.description !== undefined) members.description = prompt.description;
  return members;
}

/**
 * A resource as `resources/list` gives it.
 *
 * @upstream Packages/AgentKit/Sources/AgentKit/AgentContent.swift#AgentResource
 * @upstream Packages/AgentKit/Sources/AgentKit/AgentContent.swift#AgentResource.init
 * @upstream Packages/AgentKit/Sources/AgentKit/AgentContent.swift#AgentResource.uri
 * @upstream Packages/AgentKit/Sources/AgentKit/AgentContent.swift#AgentResource.name
 * @upstream Packages/AgentKit/Sources/AgentKit/AgentContent.swift#AgentResource.title
 * @upstream Packages/AgentKit/Sources/AgentKit/AgentContent.swift#AgentResource.description
 * @upstream Packages/AgentKit/Sources/AgentKit/AgentContent.swift#AgentResource.mimeType
 * @upstream Packages/AgentKit/Sources/AgentKit/AgentContent.swift#AgentResource.size
 */
export interface AgentResource {
  readonly uri: string;
  readonly name: string;
  readonly title?: string | undefined;
  readonly description?: string | undefined;
  /** `text/markdown` when left out. */
  readonly mimeType?: string | undefined;
  readonly size?: number | undefined;
}

/** @upstream Packages/AgentKit/Sources/AgentKit/AgentContent.swift#AgentResource.listing */
export function resourceListing(resource: AgentResource): Json {
  const members: { [key: string]: Json } = {
    uri: resource.uri,
    name: resource.name,
    mimeType: resource.mimeType ?? MARKDOWN,
  };
  if (resource.title !== undefined) members.title = resource.title;
  if (resource.description !== undefined) members.description = resource.description;
  if (resource.size !== undefined) members.size = resource.size;
  return members;
}

/**
 * A resource's text, as `resources/read` gives it.
 *
 * @upstream Packages/AgentKit/Sources/AgentKit/AgentContent.swift#AgentResourceText
 * @upstream Packages/AgentKit/Sources/AgentKit/AgentContent.swift#AgentResourceText.init
 * @upstream Packages/AgentKit/Sources/AgentKit/AgentContent.swift#AgentResourceText.uri
 * @upstream Packages/AgentKit/Sources/AgentKit/AgentContent.swift#AgentResourceText.mimeType
 * @upstream Packages/AgentKit/Sources/AgentKit/AgentContent.swift#AgentResourceText.text
 */
export interface AgentResourceText {
  readonly uri: string;
  /** `text/markdown` when left out. */
  readonly mimeType?: string | undefined;
  readonly text: string;
}

/** @upstream Packages/AgentKit/Sources/AgentKit/AgentContent.swift#AgentResourceText.json */
export function resourceTextJson(resource: AgentResourceText): { [key: string]: Json } {
  return {
    contents: [{ uri: resource.uri, mimeType: resource.mimeType ?? MARKDOWN, text: resource.text }],
  };
}

const MARKDOWN = "text/markdown";
