import type { Octokit } from "octokit";

import { describe, expect, it, vi } from "vitest";

import type { RuleReporter } from "../types/rules.ts";

import { testRule } from "../tests/testRule.ts";
import { issueRequiredFieldsContent } from "./issueRequiredFieldsContent.ts";

const bugForm = `name: 🐛 Bug
description: Report a bug
title: "🐛 Bug: <short description of the bug>"
labels: [bug]
body:
  - type: checkboxes
    id: checks
    attributes:
      label: Bug Report Checklist
      options:
        - label: I have searched for related issues.
          required: true
        - label: I have read the FAQ.
          required: true
        - label: I would like to send a PR.
  - type: input
    id: playground-link
    attributes:
      label: Playground Link
      placeholder: https://example.com/play
    validations:
      required: true
  - type: textarea
    id: config
    attributes:
      label: Config
      render: javascript
      value: |
        module.exports = {
          rules: {},
        };
    validations:
      required: true
  - type: textarea
    id: expected
    attributes:
      label: Expected Result
      description: What did you expect to happen?
      placeholder: I expected no error to be reported...
    validations:
      required: true
  - type: dropdown
    id: version
    attributes:
      label: Version
      options:
        - "1"
        - "2"
    validations:
      required: true
  - type: input
    id: website
    attributes:
      label: Website
`;

const docsForm = `name: 📝 Docs
description: Report a docs issue
title: "📝 Docs: <short description>"
labels: [documentation]
body:
  - type: textarea
    id: changes
    attributes:
      label: Suggested Changes
    validations:
      required: true
  - type: textarea
    attributes:
      label: Additional Info
`;

interface BugBodyValues {
	checks?: string;
	config?: string;
	expected?: string;
	playground?: string;
	version?: string;
	website?: string;
}

function createBugBody(values: BugBodyValues = {}) {
	return [
		"### Bug Report Checklist",
		values.checks ??
			"- [x] I have searched for related issues.\n- [X] I have read the FAQ.\n- [ ] I would like to send a PR.",
		"### Playground Link",
		values.playground ?? "https://example.com/play#code=abc",
		"### Config",
		values.config ??
			"```javascript\nmodule.exports = {\n  rules: { semi: 'error' },\n};\n```",
		"### Expected Result",
		values.expected ?? "The semi rule should report on line 3.",
		"### Version",
		values.version ?? "2",
		"### Website",
		values.website ?? "_No response_",
	].join("\n\n");
}

function createGraphql(templates: Record<string, string>) {
	return vi.fn().mockResolvedValue({
		repository: {
			templateDir: {
				entries: Object.entries(templates).map(([name, text]) => ({
					name,
					object: { text },
					type: "blob",
				})),
			},
		},
	}) as unknown as Octokit["graphql"];
}

async function runOnIssue(
	data: {
		body: null | string;
		labels?: string[];
		state?: string;
		title?: string;
	},
	options: Record<string, unknown> = {},
	templates: Record<string, string> = {
		"01-bug.yml": bugForm,
		"02-docs.yml": docsForm,
	},
) {
	const report = vi.fn<RuleReporter>();
	const graphql = createGraphql(templates);

	await testRule(
		issueRequiredFieldsContent,
		{
			data: {
				body: data.body,
				labels: (data.labels ?? ["bug"]).map((name) => ({ name })),
				state: data.state ?? "open",
				title: data.title ?? "🐛 Bug: semi doesn't report",
			},
			type: "issue",
		},
		{
			octokit: { graphql },
			options: { "include-ais": true, "include-bots": true, ...options },
			report,
		},
	);

	return { graphql, report };
}

describe(issueRequiredFieldsContent.about.name, () => {
	describe("skipped issues", () => {
		it("does not report when every required field is filled out", async () => {
			const { report } = await runOnIssue({ body: createBugBody() });

			expect(report).not.toHaveBeenCalled();
		});

		it("does not check closed issues", async () => {
			const { graphql, report } = await runOnIssue({
				body: createBugBody({ playground: "." }),
				state: "closed",
			});

			expect(graphql).not.toHaveBeenCalled();
			expect(report).not.toHaveBeenCalled();
		});

		it.each([null, "", "   "])(
			"does not check issues with body %j",
			async (body) => {
				const { graphql, report } = await runOnIssue({ body });

				expect(graphql).not.toHaveBeenCalled();
				expect(report).not.toHaveBeenCalled();
			},
		);

		it("does not report when the issue doesn't match any form", async () => {
			const { report } = await runOnIssue({
				body: "### Steps\n\n.\n\n### Logs\n\n.",
			});

			expect(report).not.toHaveBeenCalled();
		});

		it("does not report when the repository has no issue forms", async () => {
			const { report } = await runOnIssue(
				{ body: createBugBody({ playground: "." }) },
				{},
				{ "bug.md": "---\nname: Bug\n---\n\n### Playground Link\n" },
			);

			expect(report).not.toHaveBeenCalled();
		});

		it("does not report fields missing from the body", async () => {
			const { report } = await runOnIssue({
				body: "### Playground Link\n\nhttps://example.com/play#abc\n\n### Expected Result\n\nAn error.",
			});

			expect(report).not.toHaveBeenCalled();
		});
	});

	describe("empty fields", () => {
		it("reports a required text field with no response", async () => {
			const { report } = await runOnIssue({
				body: createBugBody({ expected: "_No response_" }),
			});

			expect(report).toHaveBeenCalledWith({
				primary: `This issue's required "Expected Result" field is empty.`,
				suggestion: [
					`To resolve this report, edit the issue to fill out the "Expected Result" field.`,
				],
			});
		});

		it("reports a required text field that was emptied", async () => {
			const { report } = await runOnIssue({
				body: createBugBody({ playground: "" }),
			});

			expect(report).toHaveBeenCalledWith({
				primary: `This issue's required "Playground Link" field is empty.`,
				suggestion: [
					`To resolve this report, edit the issue to fill out the "Playground Link" field.`,
				],
			});
		});

		it("reports a required code field left as an empty code block", async () => {
			const { report } = await runOnIssue({
				body: createBugBody({ config: "```javascript\n\n```" }),
			});

			expect(report).toHaveBeenCalledWith({
				primary: `This issue's required "Config" field is empty.`,
				suggestion: [
					`To resolve this report, edit the issue to fill out the "Config" field.`,
				],
			});
		});

		it("reports a required dropdown with no response", async () => {
			const { report } = await runOnIssue({
				body: createBugBody({ version: "_No response_" }),
			});

			expect(report).toHaveBeenCalledWith({
				primary: `This issue's required "Version" field is empty.`,
				suggestion: [
					`To resolve this report, edit the issue to fill out the "Version" field.`,
				],
			});
		});

		it("does not report an optional field with no response", async () => {
			const { report } = await runOnIssue({
				body: createBugBody({ website: "_No response_" }),
			});

			expect(report).not.toHaveBeenCalled();
		});
	});

	describe("template text", () => {
		it("reports a required field left as its default value", async () => {
			const { report } = await runOnIssue({
				body: createBugBody({
					config: "```javascript\nmodule.exports = {\n  rules: {},\n};\n```",
				}),
			});

			expect(report).toHaveBeenCalledWith({
				primary: `This issue's required "Config" field still contains the template's default text.`,
				suggestion: [
					`To resolve this report, edit the issue to replace the "Config" field's text with information about this issue.`,
				],
			});
		});

		it("reports a default value with different whitespace", async () => {
			const { report } = await runOnIssue({
				body: createBugBody({
					config:
						"```javascript\nmodule.exports = {\n\trules: {},\n};\n\n\n```",
				}),
			});

			expect(report).toHaveBeenCalledWith(
				expect.objectContaining({
					primary: `This issue's required "Config" field still contains the template's default text.`,
				}),
			);
		});

		it("reports a default value outside of a code block", async () => {
			const { report } = await runOnIssue({
				body: createBugBody({
					config: "module.exports = {\n  rules: {},\n};",
				}),
			});

			expect(report).toHaveBeenCalledWith(
				expect.objectContaining({
					primary: `This issue's required "Config" field still contains the template's default text.`,
				}),
			);
		});

		it("reports a required field copied from its placeholder", async () => {
			const { report } = await runOnIssue({
				body: createBugBody({
					expected: "I expected no error to be reported...",
				}),
			});

			expect(report).toHaveBeenCalledWith({
				primary: `This issue's required "Expected Result" field still contains the template's example placeholder text.`,
				suggestion: [
					`To resolve this report, edit the issue to replace the "Expected Result" field's text with information about this issue.`,
				],
			});
		});

		it("does not report a default value with additions", async () => {
			const { report } = await runOnIssue({
				body: createBugBody({
					config:
						"```javascript\nmodule.exports = {\n  rules: { eqeqeq: 'error' },\n};\n```",
				}),
			});

			expect(report).not.toHaveBeenCalled();
		});

		it("does not report a default value with only parts removed", async () => {
			const { report } = await runOnIssue({
				body: createBugBody({
					config: "```javascript\nmodule.exports = {};\n```",
				}),
			});

			expect(report).not.toHaveBeenCalled();
		});

		it("does not report a default value when allow-default is enabled for it", async () => {
			const { report } = await runOnIssue(
				{
					body: createBugBody({
						config: "```javascript\nmodule.exports = {\n  rules: {},\n};\n```",
					}),
				},
				{ fields: { config: { "allow-default": true } } },
			);

			expect(report).not.toHaveBeenCalled();
		});

		it("still reports a placeholder copy when allow-default is enabled", async () => {
			const { report } = await runOnIssue(
				{
					body: createBugBody({
						expected: "I expected no error to be reported...",
					}),
				},
				{ fields: { expected: { "allow-default": true } } },
			);

			expect(report).toHaveBeenCalledWith(
				expect.objectContaining({
					primary: `This issue's required "Expected Result" field still contains the template's example placeholder text.`,
				}),
			);
		});
	});

	describe("filler content", () => {
		it.each([
			".",
			"-",
			"...",
			"?",
			"N/A",
			"n/a",
			"NA",
			"TBD",
			"todo",
			"x",
			"🤷",
			"Playground Link",
			"playground link: n/a",
		])("reports %j", async (value) => {
			const { report } = await runOnIssue({
				body: createBugBody({ playground: value }),
			});

			expect(report).toHaveBeenCalledWith({
				primary: `This issue's required "Playground Link" field doesn't contain any information.`,
				secondary: [`> ${value}`],
				suggestion: [
					`To resolve this report, edit the issue to fill out the "Playground Link" field. If the field doesn't apply to this issue, another issue template might be a better fit.`,
				],
			});
		});

		it.each([
			"No error",
			"none",
			"see above",
			"5",
			"I expected an error",
			"エラーなし",
			"没有",
		])("does not report %j", async (value) => {
			const { report } = await runOnIssue({
				body: createBugBody({ expected: value }),
			});

			expect(report).not.toHaveBeenCalled();
		});

		it("does not report words that only appear in the field's default value", async () => {
			const { report } = await runOnIssue({
				body: createBugBody({ config: "```javascript\nrules\n```" }),
			});

			expect(report).not.toHaveBeenCalled();
		});

		it("does not report words that only appear in the field's description", async () => {
			const { report } = await runOnIssue({
				body: createBugBody({ expected: "happen" }),
			});

			expect(report).not.toHaveBeenCalled();
		});

		it("truncates long quoted values to their first line", async () => {
			const { report } = await runOnIssue({
				body: createBugBody({ playground: `${".".repeat(100)}\n...` }),
			});

			expect(report).toHaveBeenCalledWith(
				expect.objectContaining({
					secondary: [`> ${".".repeat(80)}…`],
				}),
			);
		});

		it("does not check filler in optional fields", async () => {
			const { report } = await runOnIssue({
				body: createBugBody({ website: "." }),
			});

			expect(report).not.toHaveBeenCalled();
		});

		it("reports each failing field separately, in form order", async () => {
			const { report } = await runOnIssue({
				body: createBugBody({ expected: "_No response_", playground: "." }),
			});

			expect(report.mock.calls.map(([data]) => data.primary)).toEqual([
				`This issue's required "Playground Link" field doesn't contain any information.`,
				`This issue's required "Expected Result" field is empty.`,
			]);
		});
	});

	describe("checkboxes", () => {
		it("reports an unchecked required checkbox", async () => {
			const { report } = await runOnIssue({
				body: createBugBody({
					checks:
						"- [x] I have searched for related issues.\n- [ ] I have read the FAQ.",
				}),
			});

			expect(report).toHaveBeenCalledWith({
				primary: `This issue's required "Bug Report Checklist" field has an item that isn't checked:`,
				secondary: ["> - [ ] I have read the FAQ."],
				suggestion: [
					`To resolve this report, edit the issue to check that item once it's true.`,
				],
			});
		});

		it("reports multiple unchecked required checkboxes together", async () => {
			const { report } = await runOnIssue({
				body: createBugBody({
					checks:
						"- [ ] I have searched for related issues.\n- [ ] I have read the FAQ.",
				}),
			});

			expect(report).toHaveBeenCalledTimes(1);
			expect(report).toHaveBeenCalledWith({
				primary: `This issue's required "Bug Report Checklist" field has items that aren't checked:`,
				secondary: [
					"> - [ ] I have searched for related issues.",
					"> - [ ] I have read the FAQ.",
				],
				suggestion: [
					`To resolve this report, edit the issue to check those items once they're true.`,
				],
			});
		});

		it("does not report unchecked optional checkboxes", async () => {
			const { report } = await runOnIssue({
				body: createBugBody({
					checks:
						"- [x] I have searched for related issues.\n- [x] I have read the FAQ.\n- [ ] I would like to send a PR.",
				}),
			});

			expect(report).not.toHaveBeenCalled();
		});

		it("does not report required checkboxes missing from the body", async () => {
			const { report } = await runOnIssue({
				body: createBugBody({
					checks: "- [x] I have searched for related issues.",
				}),
			});

			expect(report).not.toHaveBeenCalled();
		});

		it("matches checkbox labels regardless of whitespace, case, and list marker", async () => {
			const { report } = await runOnIssue({
				body: createBugBody({
					checks:
						"* [x]  i have searched for   related issues.\n+ [ ] I HAVE READ THE FAQ.",
				}),
			});

			expect(report).toHaveBeenCalledWith(
				expect.objectContaining({
					secondary: ["> - [ ] I have read the FAQ."],
				}),
			);
		});
	});

	describe("form matching", () => {
		it("checks the fields of the form the issue was created from", async () => {
			const { report } = await runOnIssue({
				body: "### Suggested Changes\n\n.\n\n### Additional Info\n\n_No response_",
				labels: ["documentation"],
				title: "📝 Docs: typo",
			});

			expect(report).toHaveBeenCalledWith(
				expect.objectContaining({
					primary: `This issue's required "Suggested Changes" field doesn't contain any information.`,
				}),
			);
		});

		it("checks issues whose bodies use Windows line endings", async () => {
			const { report } = await runOnIssue({
				body: createBugBody({ playground: "." }).replaceAll("\n", "\r\n"),
			});

			expect(report).toHaveBeenCalledWith(
				expect.objectContaining({
					primary: `This issue's required "Playground Link" field doesn't contain any information.`,
				}),
			);
		});

		it("accepts string labels on the issue", async () => {
			const report = vi.fn();

			await testRule(
				issueRequiredFieldsContent,
				{
					data: {
						body: createBugBody({ playground: "." }),
						labels: ["bug"],
						state: "open",
						title: "🐛 Bug: semi",
					},
					type: "issue",
				},
				{
					octokit: { graphql: createGraphql({ "01-bug.yml": bugForm }) },
					report,
				},
			);

			expect(report).toHaveBeenCalledTimes(1);
		});
	});

	describe("fields option", () => {
		const playgroundPattern = {
			"playground-link": { pattern: "^https://example\\.com/play#" },
		};

		it("does not report a field that matches its pattern", async () => {
			const { report } = await runOnIssue(
				{ body: createBugBody() },
				{ fields: playgroundPattern },
			);

			expect(report).not.toHaveBeenCalled();
		});

		it("reports a field that doesn't match its pattern", async () => {
			const { report } = await runOnIssue(
				{
					body: createBugBody({
						playground: "https://codesandbox.io/p/sandbox/abc",
					}),
				},
				{ fields: playgroundPattern },
			);

			expect(report).toHaveBeenCalledWith({
				primary: `This issue's "Playground Link" field isn't in the format this repository asks for.`,
				secondary: [
					"> https://codesandbox.io/p/sandbox/abc",
					"",
					"It should match the regular expression `^https://example\\.com/play#`.",
				],
				suggestion: [
					`To resolve this report, edit the issue to change the "Playground Link" field to that format.`,
				],
			});
		});

		it("reports with a pattern-error in place of the pattern", async () => {
			const { report } = await runOnIssue(
				{ body: createBugBody({ playground: "Sorry, can't repro it there" }) },
				{
					fields: {
						"playground-link": {
							...playgroundPattern["playground-link"],
							"pattern-error":
								"Use the complex bug template if the playground can't reproduce the bug.",
						},
					},
				},
			);

			expect(report).toHaveBeenCalledWith(
				expect.objectContaining({
					secondary: [
						"> Sorry, can't repro it there",
						"",
						"Use the complex bug template if the playground can't reproduce the bug.",
					],
				}),
			);
		});

		it("checks patterns on optional fields that are filled out", async () => {
			const { report } = await runOnIssue(
				{ body: createBugBody({ website: "example.com" }) },
				{ fields: { website: { pattern: "^https://" } } },
			);

			expect(report).toHaveBeenCalledWith(
				expect.objectContaining({
					primary: `This issue's "Website" field isn't in the format this repository asks for.`,
				}),
			);
		});

		it("does not check patterns on fields with no response", async () => {
			const { report } = await runOnIssue(
				{ body: createBugBody() },
				{ fields: { website: { pattern: "^https://" } } },
			);

			expect(report).not.toHaveBeenCalled();
		});

		it("checks patterns on dropdowns", async () => {
			const { report } = await runOnIssue(
				{ body: createBugBody({ version: "1" }) },
				{ fields: { version: { pattern: "^2$" } } },
			);

			expect(report).toHaveBeenCalledWith(
				expect.objectContaining({
					primary: `This issue's "Version" field isn't in the format this repository asks for.`,
				}),
			);
		});

		it("tests patterns against the inside of a rendered code block", async () => {
			const { report } = await runOnIssue(
				{ body: createBugBody() },
				{ fields: { config: { pattern: "^module\\.exports" } } },
			);

			expect(report).not.toHaveBeenCalled();
		});

		it("only reports the first problem with a field", async () => {
			const { report } = await runOnIssue(
				{ body: createBugBody({ playground: "." }) },
				{ fields: playgroundPattern },
			);

			expect(report).toHaveBeenCalledTimes(1);
			expect(report).toHaveBeenCalledWith(
				expect.objectContaining({
					primary: `This issue's required "Playground Link" field doesn't contain any information.`,
				}),
			);
		});

		it("ignores options for field ids the form doesn't have", async () => {
			const { report } = await runOnIssue(
				{ body: createBugBody() },
				{ fields: { unknown: { pattern: "^nope$" } } },
			);

			expect(report).not.toHaveBeenCalled();
		});

		it.each([
			[
				"not an object",
				["a"],
				`issue-required-fields-content's "fields" option must be an object keyed by issue form field ids.`,
			],
			[
				"null",
				null,
				`issue-required-fields-content's "fields" option must be an object keyed by issue form field ids.`,
			],
			[
				"a field that isn't an object",
				{ a: "^x" },
				`issue-required-fields-content's "fields" option for "a" must be an object.`,
			],
			[
				"a field with unknown keys",
				{ a: { pattern: "x", regex: "y" } },
				`issue-required-fields-content's "fields" option for "a" has unknown keys: regex. Allowed keys are: allow-default, pattern, pattern-error.`,
			],
			[
				"a field with a non-string pattern",
				{ a: { pattern: 1 } },
				`issue-required-fields-content's "fields" option for "a" must have a "pattern" that is a non-empty string, if provided.`,
			],
			[
				"a field with an empty pattern",
				{ a: { pattern: "" } },
				`issue-required-fields-content's "fields" option for "a" must have a "pattern" that is a non-empty string, if provided.`,
			],
			[
				"a field with a non-boolean allow-default",
				{ a: { "allow-default": "yes" } },
				`issue-required-fields-content's "fields" option for "a" must have an "allow-default" that is a boolean, if provided.`,
			],
			[
				"a field with a pattern-error but no pattern",
				{ a: { "pattern-error": "Oops." } },
				`issue-required-fields-content's "fields" option for "a" can only have a "pattern-error" alongside a "pattern".`,
			],
			[
				"a field with an invalid pattern",
				{ a: { pattern: "(" } },
				`issue-required-fields-content's "fields" option for "a" must have a "pattern" that is a valid regular expression.`,
			],
			[
				"a field with an empty pattern-error",
				{ a: { pattern: "x", "pattern-error": " " } },
				`issue-required-fields-content's "fields" option for "a" must have a "pattern-error" that is a non-empty string, if provided.`,
			],
		])("throws for %s", async (_, fields, message) => {
			await expect(
				runOnIssue({ body: createBugBody() }, { fields }),
			).rejects.toThrow(message);
		});
	});
});
