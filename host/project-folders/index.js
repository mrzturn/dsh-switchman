/** Project folders: the per-workspace record of related directories with
 *  an access level each (design:
 *  docs/requirements-and-design/2026-12-26-project-folders-design.md).
 *  One store shared by the access layer (grants + guard), the awareness
 *  layer (tail list) and the routes (settings page, session chip). */
import { ProjectFolderStore } from "./store.js";
import { applyProjectFolderAccess } from "./access.js";
import { applyProjectFolderAwareness } from "./awareness.js";
import { applyProjectFolderRoutes } from "./routes.js";

/** Mount every project-folder layer. Never throws. */
export function applyProjectFolders(ctx, config) {
	try {
		const store = new ProjectFolderStore({ domainOf: () => ctx.get("storageDomain") });
		const access = applyProjectFolderAccess(ctx, config, { store });
		applyProjectFolderAwareness(ctx, config, { projectOf: access.projectOf });
		applyProjectFolderRoutes(ctx, { store, access });
	} catch (error) {
		ctx.logger?.warn?.(`dsh-switchman: project folders not mounted: ${error?.message ?? error}`);
	}
}
