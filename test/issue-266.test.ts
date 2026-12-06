import { expect, test, vi } from "vitest";
import {
	command,
	number,
	option,
	optional,
	positional,
	runSafely,
	string,
} from "../src";
import { parse } from "../src/newparser/parser";
import { tokenize } from "../src/newparser/tokenizer";
import { createRegisterOptions } from "./createRegisterOptions";

const failureMarker = "ISSUE_266_REGRESSION_FAILURE";
const envName = "CMD_TS_ISSUE_266_TEST_VALUE";

async function withNameEnvironment(run: () => Promise<void>): Promise<void> {
	const previousValue = process.env[envName];
	process.env[envName] = "from-env";
	try {
		await run();
	} finally {
		if (previousValue === undefined) {
			delete process.env[envName];
		} else {
			process.env[envName] = previousValue;
		}
	}
}

const numeric = command({
	name: "numeric",
	args: { port: option({ type: number, long: "port" }) },
	handler: (value) => value,
});

const withDefault = command({
	name: "with-default",
	args: {
		port: option({
			type: number,
			long: "port",
			defaultValue: () => 3000,
		}),
	},
	handler: (value) => value,
});

const withEnvironment = command({
	name: "with-environment",
	args: { name: option({ type: string, long: "name", env: envName }) },
	handler: (value) => value,
});

function createOnMissingCommand(onMissing: () => string) {
	return command({
		name: "with-on-missing",
		args: { name: option({ type: string, long: "name", onMissing }) },
		handler: (value) => value,
	});
}

const textOption = command({
	name: "text-option",
	args: { name: option({ type: string, long: "name", short: "n" }) },
	handler: (value) => value,
});

const positionals = command({
	name: "positionals",
	args: {
		a: positional({ type: string }),
		b: positional({ type: optional(string) }),
	},
	handler: (value) => value,
});

test.each(["80abc", "0x1F", "1_000", "1,5"])(
	"Issue 266 rejects the complete invalid numeric input %s",
	async (input) => {
		const result = await runSafely(numeric, ["--port", input]);
		expect(
			result._tag,
			`${failureMarker}: ${input} must not be decoded by prefix`,
		).toBe("error");
		if (result._tag === "error") {
			expect(result.error.dryRun(), failureMarker).toContain("Not a number");
		}
	},
);

test.each([
	{ input: "0", expected: 0 },
	{ input: "-10", expected: -10 },
	{ input: "1.5", expected: 1.5 },
	{ input: ".5", expected: 0.5 },
	{ input: "1.", expected: 1 },
	{ input: "1e3", expected: 1000 },
	{ input: "Infinity", expected: Number.POSITIVE_INFINITY },
	{ input: " 1 ", expected: 1 },
])("keeps valid numeric input $input", async ({ input, expected }) => {
	const result = await runSafely(numeric, ["--port", input]);
	expect(result._tag).toBe("ok");
	if (result._tag === "ok") {
		expect(result.value).toEqual({ port: expected });
	}
});

test.each(["", " ", "abc", "NaN"])(
	"keeps rejecting non-numeric input %j",
	async (input) => {
		await expect(number.from(input)).rejects.toThrow("Not a number");
	},
);

test("Issue 266 rejects an explicitly present option with no value instead of using its default", async () => {
	const result = await runSafely(withDefault, ["--port"]);
	expect(
		result._tag,
		`${failureMarker}: an explicit --port without a value must not resolve to 3000`,
	).toBe("error");
	if (result._tag === "error") {
		expect(result.error.dryRun(), failureMarker).toContain(
			"No value provided for --port",
		);
	}
});

test("keeps using the default when the option is omitted", async () => {
	const result = await runSafely(withDefault, []);
	expect(result._tag).toBe("ok");
	if (result._tag === "ok") {
		expect(result.value).toEqual({ port: 3000 });
	}
});

test("Issue 266 rejects an explicitly present option with no value instead of using its environment fallback", async () => {
	await withNameEnvironment(async () => {
		const result = await runSafely(withEnvironment, ["--name"]);
		expect(
			result._tag,
			`${failureMarker}: an explicit --name without a value must not use the environment`,
		).toBe("error");
		if (result._tag === "error") {
			expect(result.error.dryRun(), failureMarker).toContain(
				"No value provided for --name",
			);
		}
	});
});

test("keeps using the environment when the option is omitted", async () => {
	await withNameEnvironment(async () => {
		const result = await runSafely(withEnvironment, []);
		expect(result._tag).toBe("ok");
		if (result._tag === "ok") {
			expect(result.value).toEqual({ name: "from-env" });
		}
	});
});

test("Issue 266 rejects an explicitly present option with no value without calling onMissing", async () => {
	const onMissing = vi.fn(() => "from-on-missing");
	const result = await runSafely(createOnMissingCommand(onMissing), ["--name"]);
	expect(
		result._tag,
		`${failureMarker}: an explicit --name without a value must not use onMissing`,
	).toBe("error");
	expect(onMissing, failureMarker).not.toHaveBeenCalled();
	if (result._tag === "error") {
		expect(result.error.dryRun(), failureMarker).toContain(
			"No value provided for --name",
		);
	}
});

test("keeps calling onMissing when the option is omitted", async () => {
	const onMissing = vi.fn(() => "from-on-missing");
	const result = await runSafely(createOnMissingCommand(onMissing), []);
	expect(result._tag).toBe("ok");
	expect(onMissing).toHaveBeenCalledOnce();
	if (result._tag === "ok") {
		expect(result.value).toEqual({ name: "from-on-missing" });
	}
});

test.each([
	{ label: "long separate", argv: ["--name", ""] },
	{ label: "long equals", argv: ["--name="] },
	{ label: "short separate", argv: ["-n", ""] },
	{ label: "short equals", argv: ["-n="] },
])("Issue 266 preserves a $label empty option value", async ({ argv }) => {
	const result = await runSafely(textOption, argv);
	expect(
		result._tag,
		`${failureMarker}: an explicitly provided empty string is a value`,
	).toBe("ok");
	if (result._tag === "ok") {
		expect(result.value, failureMarker).toEqual({ name: "" });
	}
});

test("Issue 266 preserves an empty positional without shifting later arguments", async () => {
	const result = await runSafely(positionals, ["", "x"]);
	expect(
		result._tag,
		`${failureMarker}: an empty first positional must remain the first positional`,
	).toBe("ok");
	if (result._tag === "ok") {
		expect(result.value, failureMarker).toEqual({ a: "", b: "x" });
	}
});

test("Issue 266 parser retains an empty positional and the following argument index", () => {
	const nodes = parse(tokenize(["", "x"]), createRegisterOptions());
	expect(nodes, failureMarker).toEqual([
		{ type: "positionalArgument", index: 0, raw: "" },
		{ type: "positionalArgument", index: 1, raw: "x" },
	]);
});

test("Issue 266 parser creates a complete OptionValue for a trailing equals sign", () => {
	const registerOptions = createRegisterOptions();
	registerOptions.forceOptionLongNames.add("name");
	const nodes = parse(tokenize(["--name="]), registerOptions);
	expect(nodes, failureMarker).toEqual([
		{
			type: "longOption",
			index: 0,
			raw: "--name=",
			key: "name",
			value: {
				type: "optionValue",
				index: 6,
				delimiter: { type: "delimiter", raw: "=", index: 6 },
				node: { type: "value", raw: "", index: 7 },
				raw: "=",
			},
		},
	]);
});
