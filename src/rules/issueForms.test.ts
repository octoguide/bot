import { describe, expect, it } from "vitest";

import type { IssueForm } from "./issueForms.ts";

import {
	findIssueForm,
	normalizeText,
	parseIssueForm,
	readBodyHeadings,
	readIssueFormSections,
} from "./issueForms.ts";

const bugFormContents = `name: 🐛 Bug
description: Report a bug
title: "🐛 Bug: <short description of the bug>"
labels:
  - "type: bug"
  - triage
body:
  - type: markdown
    attributes:
      value: Thanks for filing!
  - type: checkboxes
    id: checks
    attributes:
      label: Bug Report Checklist
      options:
        - label: I have searched for related issues.
          required: true
        - label: I would like to send a PR.
  - type: input
    id: playground
    attributes:
      label: Playground Link
      placeholder: https://example.com/play
    validations:
      required: true
  - type: textarea
    id: config
    attributes:
      label: Config
      description: A minimal config.
      render: javascript
      value: |
        module.exports = {};
    validations:
      required: true
  - type: dropdown
    id: severity
    attributes:
      label: Severity
      options:
        - Low
        - High
  - type: textarea
    attributes:
      label: Additional Info
`;

function createForm(overrides: Partial<IssueForm> & Pick<IssueForm, "fields">) {
	return {
		labels: [],
		path: ".github/ISSUE_TEMPLATE/form.yml",
		title: undefined,
		...overrides,
	};
}

function createTextField(label: string) {
	return {
		description: undefined,
		id: undefined,
		label,
		placeholder: undefined,
		render: undefined,
		required: true,
		type: "textarea" as const,
		value: undefined,
	};
}

function parseBugForm() {
	const form = parseIssueForm({
		contents: bugFormContents,
		path: ".github/ISSUE_TEMPLATE/01-bug.yml",
	});
	if (!form) {
		throw new Error("Expected the bug form to parse.");
	}

	return form;
}

describe(parseIssueForm, () => {
	it("parses the fields, labels, and title of an issue form", () => {
		expect(parseBugForm()).toEqual({
			fields: [
				{
					id: "checks",
					label: "Bug Report Checklist",
					options: [
						{ label: "I have searched for related issues.", required: true },
						{ label: "I would like to send a PR.", required: false },
					],
					type: "checkboxes",
				},
				{
					description: undefined,
					id: "playground",
					label: "Playground Link",
					placeholder: "https://example.com/play",
					render: undefined,
					required: true,
					type: "input",
					value: undefined,
				},
				{
					description: "A minimal config.",
					id: "config",
					label: "Config",
					placeholder: undefined,
					render: "javascript",
					required: true,
					type: "textarea",
					value: "module.exports = {};\n",
				},
				{
					id: "severity",
					label: "Severity",
					required: false,
					type: "dropdown",
				},
				{
					description: undefined,
					id: undefined,
					label: "Additional Info",
					placeholder: undefined,
					render: undefined,
					required: false,
					type: "textarea",
					value: undefined,
				},
			],
			labels: ["type: bug", "triage"],
			path: ".github/ISSUE_TEMPLATE/01-bug.yml",
			title: "🐛 Bug: <short description of the bug>",
		});
	});

	it("parses labels given as a comma-separated string", () => {
		expect(
			parseIssueForm({
				contents: `labels: "bug, triage ,"\nbody:\n  - type: input\n    attributes:\n      label: Name\n`,
				path: "form.yaml",
			})?.labels,
		).toEqual(["bug", "triage"]);
	});

	it("ignores non-string labels", () => {
		expect(
			parseIssueForm({
				contents: `labels: [bug, 1, null]\nbody:\n  - type: input\n    attributes:\n      label: Name\n`,
				path: "form.yaml",
			})?.labels,
		).toEqual(["bug"]);
	});

	it("ignores render on input fields", () => {
		expect(
			parseIssueForm({
				contents: `body:\n  - type: input\n    attributes:\n      label: Name\n      render: shell\n`,
				path: "form.yml",
			})?.fields[0],
		).toMatchObject({ render: undefined, type: "input" });
	});

	it("ignores non-string attribute values", () => {
		expect(
			parseIssueForm({
				contents: `body:\n  - type: input\n    attributes:\n      label: Version\n      value: 5\n`,
				path: "form.yml",
			})?.fields[0],
		).toMatchObject({ value: undefined });
	});

	it("skips element types it doesn't know about", () => {
		expect(
			parseIssueForm({
				contents: `body:\n  - type: future\n    attributes:\n      label: Future\n  - type: input\n    attributes:\n      label: Name\n`,
				path: "form.yml",
			})?.fields.map((field) => field.label),
		).toEqual(["Name"]);
	});

	it.each([
		[
			"a Markdown template",
			"---\nname: Bug\n---\n\n### Description\n",
			"bug.md",
		],
		["a config file", "blank_issues_enabled: false\n", "config.yml"],
		["invalid YAML", "body: [\n", "form.yml"],
		["a body that isn't an array", "body: nope\n", "form.yml"],
		["a non-object document", "- just a list\n", "form.yml"],
		[
			"a body with only markdown elements",
			"body:\n  - type: markdown\n    attributes:\n      value: Hi\n",
			"form.yml",
		],
		[
			"a field without a label",
			"body:\n  - type: input\n    attributes:\n      placeholder: Hi\n",
			"form.yml",
		],
		["a field without attributes", "body:\n  - type: textarea\n", "form.yml"],
		[
			"checkboxes without options",
			"body:\n  - type: checkboxes\n    attributes:\n      label: Checks\n",
			"form.yml",
		],
		[
			"a checkbox option without a label",
			"body:\n  - type: checkboxes\n    attributes:\n      label: Checks\n      options:\n        - required: true\n",
			"form.yml",
		],
	])("returns undefined for %s", (_, contents, path) => {
		expect(parseIssueForm({ contents, path })).toBeUndefined();
	});
});

describe(readBodyHeadings, () => {
	it("collects normalized level-three headings", () => {
		expect(
			readBodyHeadings(
				"### First  Heading\n\ntext\n\n## Not this\n#### Nor this\n### Second\r\n",
			),
		).toEqual(["first heading", "second"]);
	});
});

describe(readIssueFormSections, () => {
	it("reads each field's rendered text", () => {
		const form = parseBugForm();
		const sections = readIssueFormSections(
			[
				"### Bug Report Checklist",
				"",
				"- [x] I have searched for related issues.",
				"- [ ] I would like to send a PR.",
				"",
				"### Playground Link",
				"",
				"https://example.com/play#abc",
				"",
				"### Config",
				"",
				"```javascript",
				"module.exports = { rules: {} };",
				"```",
				"",
				"### Severity",
				"",
				"_No response_",
				"",
				"### Additional Info",
				"",
				"_No response_",
			].join("\r\n"),
			form,
		);

		expect([...sections].map(([field, text]) => [field.label, text])).toEqual([
			[
				"Bug Report Checklist",
				"- [x] I have searched for related issues.\n- [ ] I would like to send a PR.",
			],
			["Playground Link", "https://example.com/play#abc"],
			["Config", "```javascript\nmodule.exports = { rules: {} };\n```"],
			["Severity", "_No response_"],
			["Additional Info", "_No response_"],
		]);
	});

	it("keeps headings that don't match a later field inside the current field", () => {
		const form = createForm({
			fields: [createTextField("Description"), createTextField("Expected")],
		});

		const sections = readIssueFormSections(
			[
				"### Description",
				"",
				"### Description",
				"### My own heading",
				"text",
				"### Expected",
				"",
				"### Description",
				"more",
			].join("\n"),
			form,
		);

		expect([...sections.values()]).toEqual([
			"### Description\n### My own heading\ntext",
			"### Description\nmore",
		]);
	});

	it("ignores text before the first field heading", () => {
		const form = createForm({ fields: [createTextField("Description")] });

		const sections = readIssueFormSections(
			"Preamble\n\n### Description\n\nHello",
			form,
		);

		expect([...sections.values()]).toEqual(["Hello"]);
	});

	it("leaves out fields whose headings are missing", () => {
		const form = createForm({
			fields: [createTextField("Description"), createTextField("Expected")],
		});

		const sections = readIssueFormSections("### Expected\n\nHello", form);

		expect([...sections].map(([field, text]) => [field.label, text])).toEqual([
			["Expected", "Hello"],
		]);
	});

	it("matches headings case-insensitively", () => {
		const form = createForm({ fields: [createTextField("Description")] });

		const sections = readIssueFormSections("### DESCRIPTION\n\nHello", form);

		expect([...sections.values()]).toEqual(["Hello"]);
	});
});

describe(findIssueForm, () => {
	const bug = createForm({
		fields: [
			createTextField("Checklist"),
			createTextField("Playground Link"),
			createTextField("Expected"),
			createTextField("Actual"),
		],
		labels: ["bug"],
		path: "bug.yml",
		title: "Bug: <description>",
	});

	const complexBug = createForm({
		fields: [
			createTextField("Checklist"),
			createTextField("Repository Link"),
			createTextField("Expected"),
			createTextField("Actual"),
		],
		labels: ["bug"],
		path: "complex-bug.yml",
		title: "Bug: <description>",
	});

	const docs = createForm({
		fields: [
			createTextField("Checklist"),
			createTextField("Suggested Changes"),
		],
		labels: ["documentation"],
		path: "docs.yml",
		title: "Docs: <description>",
	});

	const toBody = (headings: string[]) =>
		headings.map((heading) => `### ${heading}\n\ntext`).join("\n\n");

	it("returns undefined when the body has no headings", () => {
		expect(
			findIssueForm([bug, docs], { body: "Hi", labels: [], title: "Hi" }),
		).toBeUndefined();
	});

	it("returns undefined when there are no forms", () => {
		expect(
			findIssueForm([], {
				body: toBody(["Checklist"]),
				labels: [],
				title: "Hi",
			}),
		).toBeUndefined();
	});

	it("returns the form whose labels match the body's headings", () => {
		expect(
			findIssueForm([bug, complexBug, docs], {
				body: toBody(["Checklist", "Repository Link", "Expected", "Actual"]),
				labels: [],
				title: "Something",
			}),
		).toBe(complexBug);
	});

	it("tolerates a heading the form doesn't have", () => {
		expect(
			findIssueForm([bug, docs], {
				body: toBody(["Checklist", "Playground Link", "Expected", "Notes"]),
				labels: [],
				title: "Something",
			}),
		).toBe(bug);
	});

	it("returns undefined when headings barely overlap any form", () => {
		expect(
			findIssueForm([bug, docs], {
				body: toBody(["Checklist", "Steps", "Logs", "Versions"]),
				labels: [],
				title: "Something",
			}),
		).toBeUndefined();
	});

	it("breaks similarity ties by the form's labels being on the issue", () => {
		const docsWithSameFields = { ...docs, fields: bug.fields };

		expect(
			findIssueForm([bug, docsWithSameFields], {
				body: toBody(["Checklist", "Playground Link", "Expected", "Actual"]),
				labels: ["documentation"],
				title: "Something",
			}),
		).toBe(docsWithSameFields);
	});

	it("breaks similarity and label ties by the title's shared prefix", () => {
		const docsWithSameFields = { ...docs, fields: bug.fields };

		expect(
			findIssueForm([bug, docsWithSameFields], {
				body: toBody(["Checklist", "Playground Link", "Expected", "Actual"]),
				labels: [],
				title: "Docs: typo on the home page",
			}),
		).toBe(docsWithSameFields);
	});

	it("returns undefined when forms can't be told apart", () => {
		const bugCopy = { ...bug, path: "bug-copy.yml" };

		expect(
			findIssueForm([bug, bugCopy], {
				body: toBody(["Checklist", "Playground Link", "Expected", "Actual"]),
				labels: ["bug"],
				title: "Bug: crash",
			}),
		).toBeUndefined();
	});
});

describe(normalizeText, () => {
	it("collapses whitespace, trims, and lowercases", () => {
		expect(normalizeText("  Hello \n\t World ")).toBe("hello world");
	});
});
