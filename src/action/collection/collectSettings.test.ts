import { beforeEach, describe, expect, it, vi } from "vitest";

import { collectSettings } from "./collectSettings.ts";

const defaultFooter =
	"🗺️ This message was posted automatically by [OctoGuide](https://octo.guide): a bot for GitHub repository best practices.";

const mockGetInput = vi.fn<(name: string) => string>();

vi.mock("@actions/core", () => ({
	get getInput() {
		return mockGetInput;
	},
}));

const mockInputs = (inputs: Record<string, string> = {}) => {
	mockGetInput.mockImplementation((name) => inputs[name] ?? "");
};

beforeEach(() => {
	mockInputs({ config: "recommended" });
});

describe("collectSettings", () => {
	it("returns default settings when recommended is provided", () => {
		const actual = collectSettings();

		expect(actual).toEqual({
			comments: { footer: defaultFooter, header: "" },
			config: "recommended",
			options: {
				"include-ais": false,
				"include-associations": [],
				"include-bots": false,
			},
			rules: {},
		});
	});

	it("throws an error when config is missing, even if rules are provided", () => {
		mockInputs({ rules: '{"pr-title-conventional": true}' });

		expect(() => collectSettings()).toThrow(
			"Missing required `config` input for OctoGuide/bot. Set `with.config` to 'recommended', 'strict', or 'none'. See https://octo.guide/get-started#config.",
		);
	});

	it.each(["strict", "none"] as const)(
		"returns the %s config when it is provided",
		(config) => {
			mockInputs({ config });

			expect(collectSettings().config).toBe(config);
		},
	);

	it("throws an error when an unknown config is provided", () => {
		mockInputs({ config: "unknown-config" });

		expect(() => collectSettings()).toThrow(
			"Unknown config provided: unknown-config",
		);
	});

	it("throws an error when the rules input is invalid JSON", () => {
		mockInputs({ config: "recommended", rules: "{invalid json}" });

		expect(() => collectSettings()).toThrow('Could not parse "rules" input:');
	});

	it("parses include-ais as true when it is provided as true", () => {
		mockInputs({ config: "recommended", "include-ais": "true" });

		const actual = collectSettings();

		expect(actual.options?.["include-ais"]).toBe(true);
	});

	it("returns customized settings when inputs are provided", () => {
		mockInputs({
			"comment-footer": "Custom footer!",
			"comment-header": "Custom header!",
			config: "strict",
			"include-ais": "false",
			"include-associations": "MEMBER, OWNER",
			"include-bots": "true",
			rules: `{"comment-meaningful": false}`,
		});

		const actual = collectSettings();

		expect(actual).toEqual({
			comments: { footer: "Custom footer!", header: "Custom header!" },
			config: "strict",
			options: {
				"include-ais": false,
				"include-associations": ["MEMBER", "OWNER"],
				"include-bots": true,
			},
			rules: { "comment-meaningful": false },
		});
	});
});
