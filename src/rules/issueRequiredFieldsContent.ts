import type { RuleContext, RuleOptions } from "../types/rules.ts";
import type {
	IssueForm,
	IssueFormCheckboxesField,
	IssueFormField,
	IssueFormTextField,
} from "./issueForms.ts";

import { findTemplateFiles } from "../action/findTemplateFiles.ts";
import { defineRule } from "./defineRule.ts";
import {
	findIssueForm,
	NO_RESPONSE,
	normalizeText,
	parseIssueForm,
	readIssueFormSections,
} from "./issueForms.ts";

/**
 * Words that on their own are commonly used to skip a field without answering it.
 * Single letters (such as the "N" and "A" in "N/A") are also ignored.
 */
const FILLER_WORDS = new Set(["asdf", "idk", "na", "tba", "tbd", "todo"]);

/**
 * How many characters of a field's value to quote in a report.
 */
const MAXIMUM_QUOTE_LENGTH = 80;

const RULE_NAME = "issue-required-fields-content";

const WORDS = /[\p{L}\p{N}]+/gu;

interface FieldOptions {
	/**
	 * Whether the field may be left as its default `value`.
	 */
	allowDefault: boolean;

	/**
	 * A regular expression the field's text must match, if it isn't empty.
	 */
	pattern: FieldPattern | undefined;
}

interface FieldPattern {
	/**
	 * Sentence to report in place of the pattern itself.
	 */
	error: string | undefined;

	regExp: RegExp;

	/**
	 * The pattern as the user wrote it, since `RegExp#source` escapes slashes.
	 */
	source: string;
}

export const issueRequiredFieldsContent = defineRule({
	about: {
		config: "recommended",
		description:
			"Issues created from issue forms should fill out required fields with real content.",
		explanation: [
			`This repository's issue forms mark some fields as required because maintainers need that information to understand and act on issues.`,
			`Filling them with placeholder text such as "." or "N/A", or leaving their default text as-is, makes the issue much harder to triage.`,
		],
		name: RULE_NAME,
	},
	async issue(context, entity) {
		const fieldOptions = getFieldsOption(context.options);

		if (entity.data.state !== "open" || !entity.data.body?.trim()) {
			return;
		}

		const files = await findTemplateFiles(context.octokit, "issue");
		const forms = files
			.map(parseIssueForm)
			.filter((form): form is IssueForm => form !== undefined);

		const form = findIssueForm(forms, {
			body: entity.data.body,
			labels: entity.data.labels.map((label) =>
				typeof label === "string" ? label : (label.name ?? ""),
			),
			title: entity.data.title,
		});
		if (!form) {
			return;
		}

		const sections = readIssueFormSections(entity.data.body, form);

		for (const field of form.fields) {
			const raw = sections.get(field);

			// Fields missing from the body entirely are skipped, not reported.
			// They're more likely added to the form after the issue was created than deleted.
			if (raw === undefined) {
				continue;
			}

			checkField(context, field, raw, fieldOptions);
		}
	},
});

function checkCheckboxes(
	context: RuleContext,
	field: IssueFormCheckboxesField,
	raw: string,
) {
	const states = new Map<string, boolean>();

	for (const line of raw.split("\n")) {
		const match = /^\s*[*+-]\s+\[([ x])\]\s(.+)$/i.exec(line);
		if (match) {
			states.set(normalizeText(match[2]), match[1] !== " ");
		}
	}

	// Options whose line is missing are skipped for the same reason as missing fields.
	const unchecked = field.options.filter(
		(option) =>
			option.required && states.get(normalizeText(option.label)) === false,
	);
	if (!unchecked.length) {
		return;
	}

	context.report({
		primary:
			unchecked.length === 1
				? `This issue's required "${field.label}" field has an item that isn't checked:`
				: `This issue's required "${field.label}" field has items that aren't checked:`,
		secondary: unchecked.map((option) => `> - [ ] ${option.label}`),
		suggestion: [
			`To resolve this report, edit the issue to check ${unchecked.length === 1 ? "that item" : "those items"} once ${unchecked.length === 1 ? "it's" : "they're"} true.`,
		],
	});
}

function checkField(
	context: RuleContext,
	field: IssueFormField,
	raw: string,
	fieldOptions: Map<string, FieldOptions>,
) {
	if (field.type === "checkboxes") {
		checkCheckboxes(context, field, raw);
		return;
	}

	const value = normalizeValue(field, raw);
	const options =
		field.id === undefined ? undefined : fieldOptions.get(field.id);

	if (!value) {
		if (field.required) {
			context.report({
				primary: `This issue's required "${field.label}" field is empty.`,
				suggestion: [
					`To resolve this report, edit the issue to fill out the "${field.label}" field.`,
				],
			});
		}
		return;
	}

	if (
		field.required &&
		field.type !== "dropdown" &&
		checkTextContent(context, field, value, options?.allowDefault ?? false)
	) {
		return;
	}

	const pattern = options?.pattern;
	if (pattern && !pattern.regExp.test(value)) {
		context.report({
			primary: `This issue's "${field.label}" field isn't in the format this repository asks for.`,
			secondary: [
				quote(value),
				"",
				pattern.error ??
					`It should match the regular expression \`${pattern.source}\`.`,
			],
			suggestion: [
				`To resolve this report, edit the issue to change the "${field.label}" field to that format.`,
			],
		});
	}
}

/**
 * Reports a required text field left as template text or filler.
 * @returns Whether a report was made.
 */
function checkTextContent(
	context: RuleContext,
	field: IssueFormTextField,
	value: string,
	allowDefault: boolean,
) {
	const unchangedFrom = [
		[allowDefault ? undefined : field.value, "default text"],
		[field.placeholder, "example placeholder text"],
	].find(
		([templateText]) =>
			templateText && normalizeText(templateText) === normalizeText(value),
	)?.[1];

	if (unchangedFrom) {
		context.report({
			primary: `This issue's required "${field.label}" field still contains the template's ${unchangedFrom}.`,
			suggestion: [
				`To resolve this report, edit the issue to replace the "${field.label}" field's text with information about this issue.`,
			],
		});
		return true;
	}

	// Only the label's words are treated as template text here, not the default value's.
	// A slightly edited default can be a real answer, such as default reproduction steps.
	if (hasInformativeWords(value, field.label)) {
		return false;
	}

	context.report({
		primary: `This issue's required "${field.label}" field doesn't contain any information.`,
		secondary: [quote(value)],
		suggestion: [
			`To resolve this report, edit the issue to fill out the "${field.label}" field. If the field doesn't apply to this issue, another issue template might be a better fit.`,
		],
	});
	return true;
}

function getFieldsOption(options: RuleOptions) {
	const fields = new Map<string, FieldOptions>();
	const value = options.fields;

	if (value === undefined) {
		return fields;
	}

	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		throw new Error(
			`${RULE_NAME}'s "fields" option must be an object keyed by issue form field ids.`,
		);
	}

	for (const [id, fieldValue] of Object.entries(value)) {
		const prefix = `${RULE_NAME}'s "fields" option for "${id}"`;

		if (
			typeof fieldValue !== "object" ||
			fieldValue === null ||
			Array.isArray(fieldValue)
		) {
			throw new Error(`${prefix} must be an object.`);
		}

		const {
			"allow-default": allowDefault,
			pattern,
			"pattern-error": patternError,
			...rest
		} = fieldValue as Record<string, unknown>;

		const unknownKeys = Object.keys(rest);
		if (unknownKeys.length) {
			throw new Error(
				`${prefix} has unknown keys: ${unknownKeys.join(", ")}. Allowed keys are: allow-default, pattern, pattern-error.`,
			);
		}

		if (allowDefault !== undefined && typeof allowDefault !== "boolean") {
			throw new Error(
				`${prefix} must have an "allow-default" that is a boolean, if provided.`,
			);
		}

		if (pattern !== undefined && (typeof pattern !== "string" || !pattern)) {
			throw new Error(
				`${prefix} must have a "pattern" that is a non-empty string, if provided.`,
			);
		}

		if (
			patternError !== undefined &&
			(typeof patternError !== "string" || !patternError.trim())
		) {
			throw new Error(
				`${prefix} must have a "pattern-error" that is a non-empty string, if provided.`,
			);
		}

		if (patternError !== undefined && pattern === undefined) {
			throw new Error(
				`${prefix} can only have a "pattern-error" alongside a "pattern".`,
			);
		}

		fields.set(id, {
			allowDefault: allowDefault ?? false,
			pattern:
				pattern === undefined
					? undefined
					: {
							error: patternError,
							regExp: parsePattern(pattern, prefix),
							source: pattern,
						},
		});
	}

	return fields;
}

/**
 * @returns Whether the value has any words beyond the field's label and common filler.
 */
function hasInformativeWords(value: string, label: string) {
	const labelWords = new Set(label.toLowerCase().match(WORDS) ?? []);

	return (value.toLowerCase().match(WORDS) ?? []).some(
		(word) =>
			!labelWords.has(word) &&
			!FILLER_WORDS.has(word) &&
			!/^\p{L}$/u.test(word),
	);
}

/**
 * Converts a field's rendered text back into roughly what was entered into it.
 */
function normalizeValue(
	field: Exclude<IssueFormField, IssueFormCheckboxesField>,
	raw: string,
) {
	if (raw === NO_RESPONSE) {
		return "";
	}

	if (field.type === "textarea" && field.render !== undefined) {
		const fenced = /^(`{3,})[^\n`]*\n([\s\S]*?)\n?\1$/.exec(raw);
		if (fenced) {
			return fenced[2].trim();
		}
	}

	return raw;
}

function parsePattern(pattern: string, prefix: string) {
	try {
		return new RegExp(pattern);
	} catch {
		throw new Error(
			`${prefix} must have a "pattern" that is a valid regular expression.`,
		);
	}
}

function quote(value: string) {
	const [firstLine] = value.split("\n");
	const truncated =
		firstLine.length > MAXIMUM_QUOTE_LENGTH ||
		firstLine.length !== value.length;

	return `> ${firstLine.slice(0, MAXIMUM_QUOTE_LENGTH)}${truncated ? "…" : ""}`;
}
