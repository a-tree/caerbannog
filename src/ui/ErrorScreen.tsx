import { Component, type ReactNode } from 'react'
import type { Session } from '../application/session.ts'
import { saveMessageOf } from './messages.ts'

interface Props {
  readonly session: Session
  readonly children: ReactNode
}
interface State {
  readonly failed: boolean
  readonly message: string
}

/** 表示の不具合で画面が消えたときに、進行を失わずに済む手段を出す。ゲームの状態は session に残っている */
export class ErrorScreen extends Component<Props, State> {
  override state: State = { failed: false, message: '' }

  static getDerivedStateFromError(): State {
    return { failed: true, message: '' }
  }

  override render() {
    if (!this.state.failed) return this.props.children
    return (
      <main>
        <h1>画面を表示できませんでした</h1>
        <button
          type="button"
          onClick={() => {
            this.setState({ failed: false })
          }}
        >
          画面を作り直す
        </button>
        <button
          type="button"
          onClick={() => {
            this.setState({ message: saveMessageOf(this.props.session.save()) })
          }}
        >
          セーブ
        </button>
        <p role="status">{this.state.message}</p>
      </main>
    )
  }
}
