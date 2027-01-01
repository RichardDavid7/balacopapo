import { describe, it, expect } from 'vitest';
import {
  initialChessPosition,
  getLegalChessMoves,
  applyChessPositionMove,
  formatMoveSan,
  buildChessPgn,
  type ChessPosition,
} from './ChessGame';

describe('ChessGame rules (castling, en passant, SAN & PGN)', () => {
  it('supports kingside castling (O-O) and moves the rook alongside the king', () => {
    const pos = initialChessPosition();
    // Clear f1 (61) and g1 (62)
    pos.board[61] = null;
    pos.board[62] = null;

    const moves = getLegalChessMoves(pos, 'w');
    const castleK = moves.find((m) => m.from === 60 && m.to === 62 && m.castle === 'K');
    expect(castleK).toBeDefined();

    const { next, captured } = applyChessPositionMove(pos, castleK!);
    expect(captured).toBeNull();
    expect(next.board[62]).toBe('K');
    expect(next.board[61]).toBe('R');
    expect(next.board[60]).toBeNull();
    expect(next.board[63]).toBeNull();
    expect(next.castling.wK).toBe(false);
    expect(next.castling.wQ).toBe(false);
    expect(formatMoveSan(pos, castleK!, next, captured)).toBe('O-O');
  });

  it('supports queenside castling (O-O-O) and blocks castling through an attacked square', () => {
    const pos = initialChessPosition();
    pos.board[57] = null;
    pos.board[58] = null;
    pos.board[59] = null;

    const legal = getLegalChessMoves(pos, 'w');
    const castleQ = legal.find((m) => m.from === 60 && m.to === 58 && m.castle === 'Q');
    expect(castleQ).toBeDefined();
    const { next, captured } = applyChessPositionMove(pos, castleQ!);
    expect(formatMoveSan(pos, castleQ!, next, captured)).toBe('O-O-O');

    // Place a black rook attacking d1 (59) -> must forbid queenside castling
    const attacked: ChessPosition = {
      ...pos,
      board: [...pos.board],
    };
    attacked.board[51] = null; // remove d2 pawn
    attacked.board[35] = 'r'; // black rook on d4 attacking d1
    const movesAttacked = getLegalChessMoves(attacked, 'w');
    expect(movesAttacked.some((m) => m.castle === 'Q')).toBe(false);
  });

  it('supports en passant capture and removes the passed pawn', () => {
    const pos = initialChessPosition();
    // Place white pawn on e5 (28) and advance black pawn d7 (11) -> d5 (27)
    pos.board[52] = null;
    pos.board[28] = 'P';
    pos.turn = 'b';
    const { next: afterDouble } = applyChessPositionMove(pos, { from: 11, to: 27 });
    expect(afterDouble.enPassantTarget).toBe(19); // d6

    const moves = getLegalChessMoves(afterDouble, 'w');
    const ep = moves.find((m) => m.from === 28 && m.to === 19 && m.enPassant);
    expect(ep).toBeDefined();

    const { next: afterEp, captured } = applyChessPositionMove(afterDouble, ep!);
    expect(captured).toBe('p');
    expect(afterEp.board[19]).toBe('P');
    expect(afterEp.board[27]).toBeNull();
    expect(formatMoveSan(afterDouble, ep!, afterEp, captured)).toBe('exd6');
  });

  it('builds valid PGN output from move history', () => {
    const pgn = buildChessPgn({
      whiteName: 'Alice',
      blackName: 'Bob',
      timeControlSec: 300,
      result: 'w',
      history: [
        { ply: 1, side: 'w', san: 'e4', from: 52, to: 36 },
        { ply: 2, side: 'b', san: 'e5', from: 12, to: 28 },
        { ply: 3, side: 'w', san: 'Nf3', from: 62, to: 45 },
      ],
    });
    expect(pgn).toContain('[White "Alice"]');
    expect(pgn).toContain('[Black "Bob"]');
    expect(pgn).toContain('[TimeControl "300"]');
    expect(pgn).toContain('[Result "1-0"]');
    expect(pgn).toContain('1. e4 e5 2. Nf3 1-0');
  });
});
