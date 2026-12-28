import type { LocatedOctokit } from "../types/octokit.ts";

/**
 * Paths where a single GitHub issue template might be located according to GitHub documentation.
 * @see https://docs.github.com/en/communities/using-templates-to-encourage-useful-issues-and-pull-requests/about-issue-and-pull-request-templates#pull-request-templates
 */
export const ISSUE_TEMPLATE_PATHS = [
	".github/ISSUE_TEMPLATE.md",
	".github/issue_template.md",
	"docs/ISSUE_TEMPLATE.md",
	"docs/issue_template.md",
	"ISSUE_TEMPLATE.md",
	"issue_template.md",
];

/**
 * Where each kind of entity's templates live.
 * Discussions only support category forms in a directory, not a single root file.
 * @see https://docs.github.com/en/discussions/managing-discussions-for-your-community/creating-discussion-category-forms
 */
export const TEMPLATE_LOCATIONS = {
	discussion: {
		directory: ".github/DISCUSSION_TEMPLATE",
		paths: [],
	},
	issue: {
		directory: ".github/ISSUE_TEMPLATE",
		paths: ISSUE_TEMPLATE_PATHS,
	},
} satisfies Record<string, TemplateLocation>;

export type TemplatedEntityType = keyof typeof TEMPLATE_LOCATIONS;

/**
 * A template file's contents, along with where it was found.
 */
export interface TemplateFile {
	/**
	 * Raw text of the template file.
	 */
	contents: string;

	/**
	 * Path of the template file, relative to the repository root.
	 */
	path: string;
}

interface GraphQLBlobObject {
	text?: string;
}

interface GraphQLEntry {
	name: string;
	object?: GraphQLBlobObject | null;
	type: string;
}

interface GraphQLRepositoryObject {
	[key: `file${number}`]: GraphQLBlobObject | null;
	templateDir?: GraphQLTreeObject | null;
}

interface GraphQLResponse {
	repository: GraphQLRepositoryObject | null;
}

interface GraphQLTreeObject {
	entries?: GraphQLEntry[];
}

interface TemplateLocation {
	directory: string;
	paths: readonly string[];
}

const TEMPLATE_EXTENSIONS = [".md", ".yaml", ".yml"];

/**
 * Collects a repository's templates for an entity type, in one GraphQL request.
 * @returns Each template file found, single-file paths first and then directory entries.
 */
export async function findTemplateFiles(
	octokit: LocatedOctokit,
	entityType: TemplatedEntityType,
): Promise<TemplateFile[]> {
	const { directory, paths } = TEMPLATE_LOCATIONS[entityType];

	const fileQueries = paths
		.map(
			(path, index) => `
		file${index}: object(expression: "HEAD:${path}") {
			... on Blob {
				text
			}
		}`,
		)
		.join("\n");

	const fullQuery = `
		query($owner: String!, $repo: String!) {
			repository(owner: $owner, name: $repo) {
				${fileQueries}
				templateDir: object(expression: "HEAD:${directory}") {
					... on Tree {
						entries {
							name
							type
							object {
								... on Blob {
									text
								}
							}
						}
					}
				}
			}
		}`;

	let graphqlResponse: GraphQLResponse;

	try {
		graphqlResponse = await octokit.graphql<GraphQLResponse>(fullQuery);
	} catch (error) {
		console.error(
			`Error fetching ${entityType} templates with GraphQL:`,
			error,
		);
		return [];
	}

	if (!graphqlResponse.repository) {
		return [];
	}

	const files: TemplateFile[] = [];

	for (let i = 0; i < paths.length; i += 1) {
		const fileData = graphqlResponse.repository[`file${i}`];
		if (typeof fileData?.text === "string") {
			files.push({ contents: fileData.text, path: paths[i] });
		}
	}

	for (const entry of graphqlResponse.repository.templateDir?.entries ?? []) {
		if (
			entry.type === "blob" &&
			TEMPLATE_EXTENSIONS.some((extension) => entry.name.endsWith(extension)) &&
			typeof entry.object?.text === "string"
		) {
			files.push({
				contents: entry.object.text,
				path: `${directory}/${entry.name}`,
			});
		}
	}

	return files;
}
