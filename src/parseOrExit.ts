import { type ICopyFilesArguments, parseArguments } from './commandLine';

// CLI boundary: a bad argument or RC file is the user's to fix, so print the message without a stack trace
export const parseOrExit = (): ICopyFilesArguments => {
  try {
    return parseArguments();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
};
