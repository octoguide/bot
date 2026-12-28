import { parse } from "yaml";

import type { TemplateFile } from "../action/findTemplateFiles.ts";

/**
 * A parsed GitHub issue form, reduced to what's needed to check issues created from it.
 * @see https://docs.github.com/en/communities/using-templates-to-encourage-useful-issues-and-pull-requests/syntax-for-issue-forms
 */
export interface IssueForm {
	/**
	 * Fields that render into the issue body, in order. Excludes `markdown` elements.
	 */
	fields: IssueFormField[];

	/**
	 * Labels GitHub adds to issues created from the form.
	 */
	labels: string[];

	/**
	 * Path of the form file, relative to the repository root.
	 */
	path: string;

	/**
	 * Default title for issues created from the form, if it specifies one.
	 */
	title: string | undefined;
}

/**
 * A checkboxes field, which renders as a Markdown task list.
 */
export interface IssueFormCheckboxesField extends IssueFormFieldBase {
	options: IssueFormCheckboxOption[];
	type: "checkboxes";
}

/**
 * A single checkbox in a checkboxes field.
 */
export interface IssueFormCheckboxOption {
	label: string;
	required: boolean;
}

/**
 * A dropdown field, which renders as its selected option(s).
 */
export interface IssueFormDropdownField extends IssueFormFieldBase {
	required: boolean;
	type: "dropdown";
}

export type IssueFormField =
	IssueFormCheckboxesField | IssueFormDropdownField | IssueFormTextField;

/**
 * An input or textarea field, which renders as the text entered into it.
 */
export interface IssueFormTextField extends IssueFormFieldBase {
	description: string | undefined;
	placeholder: string | undefined;

	/**
	 * Language a textarea's value is rendered as a code block in, if any.
	 */
	render: string | undefined;

	required: boolean;
	type: "input" | "textarea";

	/**
	 * Default text pre-filled into the field.
	 */
	value: string | undefined;
}

interface IssueFormFieldBase {
	/**
	 * The field's `id`, if it specifies one.
	 */
	id: string | undefined;

	/**
	 * The field's label, which GitHub renders as a `### ` heading in the issue body.
	 */
	label: string;
}

/**
 * What GitHub renders in an issue body for a non-required field left empty.
 */
export const NO_RESPONSE = "_No response_";

const FORM_EXTENSIONS = [".yaml", ".yml"];

const HEADING = /^### (.+)$/;

/**
 * Parses a template file as an issue form.
 * @returns The parsed form, or `undefined` if the file isn't a valid issue form.
 */
export function parseIssueForm(file: TemplateFile): IssueForm | undefined {
	if (!FORM_EXTENSIONS.some((extension) => file.path.endsWith(extension))) {
		return undefined;
	}

	let raw: unknown;

	try {
		raw = parse(file.contents);
	} catch {
		return undefined;
	}

	if (!isRecord(raw) || !Array.isArray(raw.body)) {
		return undefined;
	}

	const fields: IssueFormField[] = [];

	for (const element of raw.body) {
		if (!isRecord(element) || element.type === "markdown") {
			continue;
		}

		const field = parseIssueFormField(element);

		// A form GitHub would reject can't have been used to create the issue.
		// Bailing on the whole form avoids misreading its rendered body.
		if (field === false) {
			return undefined;
		}

		if (field) {
			fields.push(field);
		}
	}

	if (!fields.length) {
		return undefined;
	}

	return {
		fields,
		labels: parseLabels(raw.labels),
		path: file.path,
		title: getString(raw.title)?.trim(),
	};
}

/**
 * Details of an issue used to work out which form it was created from.
 */
export interface IssueFormCandidate {
	body: string;
	labels: string[];
	title: string;
}

/**
 * At least how much of an issue body's headings and a form's field labels must
 * overlap (as a Jaccard index) for the issue to be considered created from the form.
 */
const MINIMUM_HEADING_SIMILARITY = 0.5;

/**
 * Works out which issue form, if any, an issue was created from.
 *
 * GitHub doesn't record which form created an issue, so this compares the body's
 * `### ` headings against each form's field labels. Ties between equally similar
 * forms are broken by which form's labels are on the issue, then by which form's
 * default title shares the longest prefix with the issue's title.
 * @returns The single most likely form, or `undefined` if none or several are equally likely.
 */
export function findIssueForm(
	forms: IssueForm[],
	issue: IssueFormCandidate,
): IssueForm | undefined {
	const headings = new Set(readBodyHeadings(issue.body));
	if (!headings.size) {
		return undefined;
	}

	const issueLabels = new Set(issue.labels.map(normalizeText));
	const issueTitle = normalizeText(issue.title);

	const scored = forms
		.map((form) => ({
			form,
			labels: form.labels.length
				? form.labels.every((label) => issueLabels.has(normalizeText(label)))
				: false,
			similarity: computeSimilarity(
				headings,
				new Set(form.fields.map((field) => normalizeText(field.label))),
			),
			title: form.title
				? sharedPrefixLength(issueTitle, normalizeText(form.title))
				: 0,
		}))
		.filter((candidate) => candidate.similarity >= MINIMUM_HEADING_SIMILARITY)
		.sort(
			(a, b) =>
				b.similarity - a.similarity ||
				Number(b.labels) - Number(a.labels) ||
				b.title - a.title,
		);

	if (!scored.length) {
		return undefined;
	}

	const [best] = scored;
	const runnerUp = scored.at(1);

	// If the top two candidates tie on every measure, neither can be picked with confidence.
	if (
		runnerUp?.similarity === best.similarity &&
		runnerUp.labels === best.labels &&
		runnerUp.title === best.title
	) {
		return undefined;
	}

	return best.form;
}

/**
 * Collects the `### ` heading lines in an issue body, normalized.
 */
export function readBodyHeadings(body: string) {
	return splitLines(body).flatMap((line) => {
		const heading = HEADING.exec(line)?.[1];
		return heading ? [normalizeText(heading)] : [];
	});
}

/**
 * Splits an issue body created from a form into each field's raw rendered text.
 *
 * A heading only starts a field's section if it comes after the previous field's heading in the form.
 * That way, `### ` lines inside a field's own text are only treated as headings if they exactly
 * match a later field's label.
 * @returns Raw rendered text for each field whose heading is found in the body.
 */
export function readIssueFormSections(body: string, form: IssueForm) {
	const sections = new Map<IssueFormField, string>();
	let current: undefined | { field: IssueFormField; lines: string[] };
	let nextIndex = 0;

	const flush = () => {
		if (current) {
			sections.set(current.field, current.lines.join("\n").trim());
		}
	};

	for (const line of splitLines(body)) {
		const heading = HEADING.exec(line)?.[1];
		const index =
			heading === undefined
				? -1
				: form.fields.findIndex(
						(field, fieldIndex) =>
							fieldIndex >= nextIndex &&
							normalizeText(field.label) === normalizeText(heading),
					);

		if (index === -1) {
			current?.lines.push(line);
			continue;
		}

		flush();
		current = { field: form.fields[index], lines: [] };
		nextIndex = index + 1;
	}

	flush();

	return sections;
}

/**
 * Lowercases and collapses whitespace, for comparing rendered text against templates.
 */
export function normalizeText(text: string) {
	return text.replaceAll(/\s+/g, " ").trim().toLowerCase();
}

/**
 * @returns The Jaccard index of two sets: their intersection's size over their union's.
 */
function computeSimilarity(left: Set<string>, right: Set<string>) {
	let intersection = 0;

	for (const item of left) {
		if (right.has(item)) {
			intersection += 1;
		}
	}

	return intersection / (left.size + right.size - intersection);
}

function getBoolean(value: unknown) {
	return value === true;
}

function getString(value: unknown) {
	return typeof value === "string" ? value : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * @returns The parsed field, `undefined` for an unknown (skippable) element type,
 * or `false` if the element is malformed.
 */
function parseIssueFormField(
	element: Record<string, unknown>,
): false | IssueFormField | undefined {
	const attributes = isRecord(element.attributes) ? element.attributes : {};
	const label = getString(attributes.label)?.trim();
	if (!label) {
		return false;
	}

	const id = getString(element.id);
	const required =
		isRecord(element.validations) && getBoolean(element.validations.required);

	switch (element.type) {
		case "checkboxes": {
			if (!Array.isArray(attributes.options)) {
				return false;
			}

			const options: IssueFormCheckboxOption[] = [];

			for (const option of attributes.options) {
				if (!isRecord(option)) {
					return false;
				}

				const optionLabel = getString(option.label)?.trim();
				if (!optionLabel) {
					return false;
				}

				options.push({
					label: optionLabel,
					required: getBoolean(option.required),
				});
			}

			return { id, label, options, type: "checkboxes" };
		}

		case "dropdown":
			return { id, label, required, type: "dropdown" };

		case "input":
		case "textarea":
			return {
				description: getString(attributes.description),
				id,
				label,
				placeholder: getString(attributes.placeholder),
				render:
					element.type === "textarea"
						? getString(attributes.render)
						: undefined,
				required,
				type: element.type,
				value: getString(attributes.value),
			};

		// Element types GitHub adds in the future still render a ### heading,
		// but this rule doesn't know how to check them.
		default:
			return undefined;
	}
}

/**
 * Form labels may be given as an array or a comma-separated string.
 */
function parseLabels(labels: unknown) {
	const items =
		typeof labels === "string"
			? labels.split(",")
			: Array.isArray(labels)
				? labels.filter((label) => typeof label === "string")
				: [];

	return items.map((label) => label.trim()).filter(Boolean);
}

function sharedPrefixLength(left: string, right: string) {
	let length = 0;

	while (
		length < left.length &&
		length < right.length &&
		left[length] === right[length]
	) {
		length += 1;
	}

	return length;
}

function splitLines(text: string) {
	return text.replaceAll("\r\n", "\n").split("\n");
}
