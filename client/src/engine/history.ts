import type { BoardElement } from '../types/board';

export interface HistoryCommand {
  type: 'add' | 'delete' | 'update';
  elementId: string;
  before: BoardElement | null;
  after: BoardElement | null;
}

export class HistoryManager {
  private undoStack: HistoryCommand[] = [];
  private redoStack: HistoryCommand[] = [];
  private maxHistory = 100;

  push(command: HistoryCommand): void {
    this.undoStack.push(command);
    if (this.undoStack.length > this.maxHistory) {
      this.undoStack.shift();
    }
    // New mutations clear the redo branch
    this.redoStack = [];
  }

  undo(): HistoryCommand | null {
    const command = this.undoStack.pop();
    if (!command) return null;
    this.redoStack.push(command);
    return command;
  }

  redo(): HistoryCommand | null {
    const command = this.redoStack.pop();
    if (!command) return null;
    this.undoStack.push(command);
    return command;
  }

  clear(): void {
    this.undoStack = [];
    this.redoStack = [];
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }
}