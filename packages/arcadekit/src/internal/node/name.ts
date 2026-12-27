/** Whether a node can have this name. A slash divides the names of a path, and the tree uses a name with a # itself. */
export const canName = (name: string) => name.trim().length > 0 && !name.includes("/") && !name.startsWith("#")
export const unnameable = "A node needs a name without a slash that does not start with #"
