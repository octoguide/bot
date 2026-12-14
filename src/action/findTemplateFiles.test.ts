import { beforeEach, describe, expect, it, vi } from "vitest";

import type { LocatedOctokit } from "../types/octokit.ts";

import { findTemplateFiles } from "./findTemplateFiles.ts";

const graphqlMock = vi.fn();

const octokit = { graphql: graphqlMock } as unknown as LocatedOctokit;

describe(findTemplateFiles, () => {
	beforeEach(() => {
		vi.resetAllMocks();
	});

	it("returns single-file templates and directory templates with their paths", async () => {
		graphqlMock.mockResolvedValue({
			repository: {
				file1: { text: "single" },
				templateDir: {
					entries: [
						{ name: "01-bug.yml", object: { text: "bug" }, type: "blob" },
						{ name: "config.yml", object: { text: "config" }, type: "blob" },
						{ name: "notes.txt", object: { text: "notes" }, type: "blob" },
					],
				},
			},
		});

		expect(await findTemplateFiles(octokit, "issue")).toEqual([
			{ contents: "single", path: ".github/issue_template.md" },
			{ contents: "bug", path: ".github/ISSUE_TEMPLATE/01-bug.yml" },
			{ contents: "config", path: ".github/ISSUE_TEMPLATE/config.yml" },
		]);
	});

	it("returns discussion category forms with their paths", async () => {
		graphqlMock.mockResolvedValue({
			repository: {
				templateDir: {
					entries: [
						{ name: "ideas.yml", object: { text: "ideas" }, type: "blob" },
					],
				},
			},
		});

		expect(await findTemplateFiles(octokit, "discussion")).toEqual([
			{ contents: "ideas", path: ".github/DISCUSSION_TEMPLATE/ideas.yml" },
		]);
	});
});
