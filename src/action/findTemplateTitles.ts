import type { LocatedOctokit } from "../types/octokit.ts";
import type { TemplatedEntityType } from "./findTemplateFiles.ts";

import { findTemplateFiles } from "./findTemplateFiles.ts";

/**
 * Collects the default (pre-filled) titles of a repository's templates.
 * @returns Each template's `title:`, for templates that specify one.
 */
export async function findTemplateTitles(
	octokit: LocatedOctokit,
	entityType: TemplatedEntityType,
): Promise<string[]> {
	const files = await findTemplateFiles(octokit, entityType);

	return files
		.map((file) => parseTemplateTitle(file.contents))
		.filter((title): title is string => title !== undefined);
}

/**
 * Reads the `title:` a template pre-fills entities with.
 * Markdown templates declare it in front matter; forms declare it at the top level.
 * @see https://docs.github.com/en/communities/using-templates-to-encourage-useful-issues-and-pull-requests/syntax-for-issue-forms
 */
function parseTemplateTitle(contents: string) {
	const frontMatter = /^---\r?\n([\s\S]*?)\r?\n---/.exec(contents);
	const title = /^title:(.*)$/m.exec(frontMatter?.[1] ?? contents)?.[1].trim();

	return title ? unquote(title) : undefined;
}

function unquote(text: string) {
	return /^(["'])[\s\S]*\1$/.test(text) ? text.slice(1, -1) : text;
}
