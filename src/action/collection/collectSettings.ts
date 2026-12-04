import * as core from "@actions/core";

import type { Settings } from "../../types/settings.ts";

import { isKnownConfig } from "../../rules/configs.ts";
import { parseIncludeAssociations } from "./parseIncludeAssociations.ts";
import { parseRules } from "./parseRules.ts";

export function collectSettings(): Settings {
	const config = core.getInput("config");
	if (!config) {
		throw new Error(
			"Missing required `config` input for OctoGuide/bot. Set `with.config` to 'recommended', 'strict', or 'none'. See https://octo.guide/get-started#config.",
		);
	}

	if (!isKnownConfig(config)) {
		throw new Error(`Unknown config provided: ${config}`);
	}

	const rules = parseRules(core.getInput("rules"));
	if (rules instanceof Error) {
		throw new Error(`Could not parse "rules" input:`, { cause: rules });
	}

	return {
		comments: {
			footer:
				core.getInput("comment-footer") ||
				"🗺️ This message was posted automatically by [OctoGuide](https://octo.guide): a bot for GitHub repository best practices.",
			header: core.getInput("comment-header"),
		},
		config,
		options: {
			"include-ais": core.getInput("include-ais") === "true",
			"include-associations": parseIncludeAssociations(
				core.getInput("include-associations"),
			),
			"include-bots": core.getInput("include-bots") === "true",
		},
		rules,
	};
}
