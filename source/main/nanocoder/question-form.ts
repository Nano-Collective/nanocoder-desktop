import type {CreateElicitationRequest} from '@agentclientprotocol/sdk';
import {z} from 'zod';
import {
	MAX_ANSWER_LENGTH,
	MAX_QUESTIONS,
	type QuestionAnswer,
	type UserQuestion,
} from '@/shared/ipc';

const label = (length: number) =>
	z
		.string()
		.min(1)
		.max(length)
		.refine(value => !!value.trim() && !/[\p{Cc}\p{Cf}]/u.test(value));
const choice = z.strictObject({
	type: z.literal('string'),
	title: label(80),
	description: label(1000),
	enum: z.array(label(300)).min(2).max(6),
});
const other = z.strictObject({
	type: z.literal('string'),
	title: label(90),
	maxLength: z.literal(MAX_ANSWER_LENGTH),
});
const form = z.object({
	mode: z.literal('form'),
	sessionId: z.string().min(1),
	toolCallId: z.string().min(1),
	requestedSchema: z.strictObject({
		type: z.literal('object'),
		properties: z.record(z.string().regex(/^q[1-6](_other)?$/), z.unknown()),
		required: z.array(z.string()).max(MAX_QUESTIONS).nullish(),
	}),
});

export function readQuestions(
	request: CreateElicitationRequest,
): UserQuestion[] | null {
	const parsed = form.safeParse(request);
	if (!parsed.success) return null;
	const {properties, required} = parsed.data.requestedSchema;
	const mandatory = new Set(required);
	const questions: UserQuestion[] = [];
	let fields = 0;
	for (let i = 1; i <= MAX_QUESTIONS; i++) {
		const key = `q${i}`;
		if (!Object.hasOwn(properties, key)) break;
		const option = choice.safeParse(properties[key]);
		if (!option.success) return null;
		const {title, description, enum: options} = option.data;
		if (new Set(options).size !== options.length) return null;
		const freeform = Object.hasOwn(properties, `${key}_other`);
		if (freeform) {
			if (!other.safeParse(properties[`${key}_other`]).success) return null;
			fields++;
		} else if (!mandatory.delete(key)) return null;
		fields++;
		questions.push({title, prompt: description, options, freeform});
	}
	return questions.length &&
		fields === Object.keys(properties).length &&
		!mandatory.size
		? questions
		: null;
}

export function answerQuestions(
	questions: UserQuestion[],
	answers: QuestionAnswer[],
): Record<string, string> | null {
	if (answers.length !== questions.length) return null;
	const content: Record<string, string> = {};
	for (const [index, question] of questions.entries()) {
		const answer = answers[index];
		const key = `q${index + 1}`;
		if ('choice' in answer) {
			const option = question.options[answer.choice];
			if (!Number.isInteger(answer.choice) || !option) return null;
			content[key] = option;
		} else {
			const text = answer.text.trim();
			if (!question.freeform || !text || answer.text.length > MAX_ANSWER_LENGTH)
				return null;
			content[`${key}_other`] = text;
		}
	}
	return content;
}
