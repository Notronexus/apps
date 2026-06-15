'use server';
/**
 * @fileOverview A Genkit flow to expand brief prompt ideas into more detailed and effective prompts.
 *
 * - aiPromptExpander - A function that handles the AI prompt expansion process.
 * - AIPromptExpanderInput - The input type for the aiPromptExpander function.
 * - AIPromptExpanderOutput - The return type for the aiPromptExpander function.
 */

import {ai} from '@/ai/genkit';
import {z} from 'genkit';

const AIPromptExpanderInputSchema = z.object({
  briefPromptIdea: z.string().describe('A brief prompt idea to be expanded.'),
});
export type AIPromptExpanderInput = z.infer<typeof AIPromptExpanderInputSchema>;

const AIPromptExpanderOutputSchema = z.string().describe('The expanded and more detailed prompt.');
export type AIPromptExpanderOutput = z.infer<typeof AIPromptExpanderOutputSchema>;

export async function aiPromptExpander(input: AIPromptExpanderInput): Promise<AIPromptExpanderOutput> {
  return aiPromptExpanderFlow(input);
}

const expandPrompt = ai.definePrompt({
  name: 'expandPrompt',
  input: {schema: AIPromptExpanderInputSchema},
  output: {schema: AIPromptExpanderOutputSchema},
  prompt: `You are an expert prompt engineer. Your task is to take a brief prompt idea and expand it into a more detailed, creative, and effective prompt suitable for a generative AI model. Focus on providing clear instructions, context, and potential elements for the AI to consider.

Brief prompt idea: {{{briefPromptIdea}}}

Expanded Prompt:`,
});

const aiPromptExpanderFlow = ai.defineFlow(
  {
    name: 'aiPromptExpanderFlow',
    inputSchema: AIPromptExpanderInputSchema,
    outputSchema: AIPromptExpanderOutputSchema,
  },
  async input => {
    const {output} = await expandPrompt(input);
    return output!;
  }
);
