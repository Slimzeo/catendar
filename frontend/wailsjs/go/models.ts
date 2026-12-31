export namespace agent {

	export class Availability {
	    provider: string;
	    installed: boolean;
	    path: string;
	    version?: string;
	    error?: string;

	    static createFrom(source: any = {}) {
	        return new Availability(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.provider = source["provider"];
	        this.installed = source["installed"];
	        this.path = source["path"];
	        this.version = source["version"];
	        this.error = source["error"];
	    }
	}

}

export namespace ai_sync {

	export class Settings {
	    provider: string;
	    codexPath: string;
	    claudePath: string;
	    dshPath: string;

	    static createFrom(source: any = {}) {
	        return new Settings(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.provider = source["provider"];
	        this.codexPath = source["codexPath"];
	        this.claudePath = source["claudePath"];
	        this.dshPath = source["dshPath"];
	    }
	}
	export class OrganizeStatus {
	    runId?: string;
	    state: string;
	    message?: string;
	    day?: string;
	    applied: number;
	    // Go type: time
	    startedAt?: any;
	    // Go type: time
	    finishedAt?: any;

	    static createFrom(source: any = {}) {
	        return new OrganizeStatus(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.runId = source["runId"];
	        this.state = source["state"];
	        this.message = source["message"];
	        this.day = source["day"];
	        this.applied = source["applied"];
	        this.startedAt = this.convertValues(source["startedAt"], null);
	        this.finishedAt = this.convertValues(source["finishedAt"], null);
	    }

		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}

	export class AgentConfiguration {
	    settings: Settings;
	    agents: agent.Availability[];

	    static createFrom(source: any = {}) {
	        return new AgentConfiguration(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.settings = this.convertValues(source["settings"], Settings);
	        this.agents = this.convertValues(source["agents"], agent.Availability);
	    }

		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class ConversationStatus {
	    state: string;
	    message: string;
	    codexPath: string;
	    runId: string;
	    lastSyncedAt: string;
	    sources: number;
	    created: number;
	    updated: number;
	    pending: number;
	    skipped: number;

	    static createFrom(source: any = {}) {
	        return new ConversationStatus(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.state = source["state"];
	        this.message = source["message"];
	        this.codexPath = source["codexPath"];
	        this.runId = source["runId"];
	        this.lastSyncedAt = source["lastSyncedAt"];
	        this.sources = source["sources"];
	        this.created = source["created"];
	        this.updated = source["updated"];
	        this.pending = source["pending"];
	        this.skipped = source["skipped"];
	    }
	}

	export class Status {
	    runId?: string;
	    state: string;
	    stage?: string;
	    message?: string;
	    provider?: string;
	    emailCount: number;
	    readEmails: number;
	    unreadableEmails: number;
	    created: number;
	    skipped: number;
	    rejected: number;
	    conflicts: number;
	    // Go type: time
	    startedAt?: any;
	    // Go type: time
	    finishedAt?: any;

	    static createFrom(source: any = {}) {
	        return new Status(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.runId = source["runId"];
	        this.state = source["state"];
	        this.stage = source["stage"];
	        this.message = source["message"];
	        this.provider = source["provider"];
	        this.emailCount = source["emailCount"];
	        this.readEmails = source["readEmails"];
	        this.unreadableEmails = source["unreadableEmails"];
	        this.created = source["created"];
	        this.skipped = source["skipped"];
	        this.rejected = source["rejected"];
	        this.conflicts = source["conflicts"];
	        this.startedAt = this.convertValues(source["startedAt"], null);
	        this.finishedAt = this.convertValues(source["finishedAt"], null);
	    }

		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}

}

export namespace calendar {

	export class ChatEvidence {
	    id: string;
	    threadId: string;
	    threadTitle: string;
	    at: number;
	    quote: string;

	    static createFrom(source: any = {}) {
	        return new ChatEvidence(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.threadId = source["threadId"];
	        this.threadTitle = source["threadTitle"];
	        this.at = source["at"];
	        this.quote = source["quote"];
	    }
	}
	export class ChatChange {
	    source: ChatEvidence;
	    taskKey: string;
	    eventId: number;
	    title: string;
	    phase: string;
	    description: string;
	    result: string;
	    needsReview: boolean;
	    baseUpdated: string;

	    static createFrom(source: any = {}) {
	        return new ChatChange(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.source = this.convertValues(source["source"], ChatEvidence);
	        this.taskKey = source["taskKey"];
	        this.eventId = source["eventId"];
	        this.title = source["title"];
	        this.phase = source["phase"];
	        this.description = source["description"];
	        this.result = source["result"];
	        this.needsReview = source["needsReview"];
	        this.baseUpdated = source["baseUpdated"];
	    }

		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class Event {
	    id: number;
	    title: string;
	    start: string;
	    end?: string;
	    color: string;
	    allDay: boolean;
	    description: string;
	    result?: string;
	    bold: boolean;
	    phase: string;
	    deadline?: string;
	    // Go type: time
	    createdAt: any;
	    // Go type: time
	    updatedAt: any;

	    static createFrom(source: any = {}) {
	        return new Event(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.title = source["title"];
	        this.start = source["start"];
	        this.end = source["end"];
	        this.color = source["color"];
	        this.allDay = source["allDay"];
	        this.description = source["description"];
	        this.result = source["result"];
	        this.bold = source["bold"];
	        this.phase = source["phase"];
	        this.deadline = source["deadline"];
	        this.createdAt = this.convertValues(source["createdAt"], null);
	        this.updatedAt = this.convertValues(source["updatedAt"], null);
	    }

		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class ChatActivity {
	    current?: Event;
	    id: number;
	    day: string;
	    state: string;
	    reason: string;
	    beforePhase: string;
	    change: ChatChange;

	    static createFrom(source: any = {}) {
	        return new ChatActivity(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.current = this.convertValues(source["current"], Event);
	        this.id = source["id"];
	        this.day = source["day"];
	        this.state = source["state"];
	        this.reason = source["reason"];
	        this.beforePhase = source["beforePhase"];
	        this.change = this.convertValues(source["change"], ChatChange);
	    }

		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}



	export class EventInput {
	    title: string;
	    start: string;
	    end?: string;
	    color: string;
	    allDay: boolean;
	    description: string;
	    result?: string;
	    bold: boolean;
	    phase?: string;
	    deadline?: string;
	    boardDay?: string;

	    static createFrom(source: any = {}) {
	        return new EventInput(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.title = source["title"];
	        this.start = source["start"];
	        this.end = source["end"];
	        this.color = source["color"];
	        this.allDay = source["allDay"];
	        this.description = source["description"];
	        this.result = source["result"];
	        this.bold = source["bold"];
	        this.phase = source["phase"];
	        this.deadline = source["deadline"];
	        this.boardDay = source["boardDay"];
	    }
	}
	export class Registration {
	    name: string;
	    url?: string;
	    deadline?: string;
	    deadlineText?: string;
	    submissionDeadline?: string;
	    submissionDeadlineText?: string;

	    static createFrom(source: any = {}) {
	        return new Registration(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.name = source["name"];
	        this.url = source["url"];
	        this.deadline = source["deadline"];
	        this.deadlineText = source["deadlineText"];
	        this.submissionDeadline = source["submissionDeadline"];
	        this.submissionDeadlineText = source["submissionDeadlineText"];
	    }
	}

	export class TaskReference {
	    id: number;
	    title: string;
	    phase: string;
	    trashed: boolean;
	    onBoard: boolean;

	    static createFrom(source: any = {}) {
	        return new TaskReference(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.title = source["title"];
	        this.phase = source["phase"];
	        this.trashed = source["trashed"];
	        this.onBoard = source["onBoard"];
	    }
	}
	export class TaskDependency {
	    prerequisite: TaskReference;
	    dependent: TaskReference;

	    static createFrom(source: any = {}) {
	        return new TaskDependency(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.prerequisite = this.convertValues(source["prerequisite"], TaskReference);
	        this.dependent = this.convertValues(source["dependent"], TaskReference);
	    }

		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class TaskPosition {
	    eventId: number;
	    x: number;
	    y: number;

	    static createFrom(source: any = {}) {
	        return new TaskPosition(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.eventId = source["eventId"];
	        this.x = source["x"];
	        this.y = source["y"];
	    }
	}
	export class BoardSnapshot {
	    events: Event[];
	    graph: TaskGraph;

	    static createFrom(source: any = {}) {
	        return new BoardSnapshot(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.events = this.convertValues(source["events"], Event);
	        this.graph = this.convertValues(source["graph"], TaskGraph);
	    }

		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}

	export class TaskGraph {
	    day: string;
	    dependencies: TaskDependency[];
	    positions: TaskPosition[];

	    static createFrom(source: any = {}) {
	        return new TaskGraph(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.day = source["day"];
	        this.dependencies = this.convertValues(source["dependencies"], TaskDependency);
	        this.positions = this.convertValues(source["positions"], TaskPosition);
	    }

		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class TrashItem {
	    id: number;
	    title: string;
	    phase: string;
	    color: string;
	    start: string;
	    // Go type: time
	    discardedAt: any;
	    discardedDay: string;
	    originalDay: string;
	    fromIdea?: boolean;

	    static createFrom(source: any = {}) {
	        return new TrashItem(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.title = source["title"];
	        this.phase = source["phase"];
	        this.color = source["color"];
	        this.start = source["start"];
	        this.discardedAt = this.convertValues(source["discardedAt"], null);
	        this.discardedDay = source["discardedDay"];
	        this.originalDay = source["originalDay"];
	    this.fromIdea = source["fromIdea"];
	    }

		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}

}

export namespace email {

	export class Account {
	    id: string;
	    address: string;
	    username: string;
	    imapHost: string;
	    imapPort: number;
	    folder: string;
	    useTLS: boolean;
	    configured: boolean;
	    hasCredential: boolean;

	    static createFrom(source: any = {}) {
	        return new Account(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.address = source["address"];
	        this.username = source["username"];
	        this.imapHost = source["imapHost"];
	        this.imapPort = source["imapPort"];
	        this.folder = source["folder"];
	        this.useTLS = source["useTLS"];
	        this.configured = source["configured"];
	        this.hasCredential = source["hasCredential"];
	    }
	}
	export class AccountInput {
	    address: string;
	    username: string;
	    imapHost: string;
	    imapPort: number;
	    folder: string;
	    useTLS: boolean;
	    secret: string;

	    static createFrom(source: any = {}) {
	        return new AccountInput(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.address = source["address"];
	        this.username = source["username"];
	        this.imapHost = source["imapHost"];
	        this.imapPort = source["imapPort"];
	        this.folder = source["folder"];
	        this.useTLS = source["useTLS"];
	        this.secret = source["secret"];
	    }
	}
	export class Message {
	    id: string;
	    messageId: string;
	    subject: string;
	    sender: string;
	    // Go type: time
	    receivedAt: any;
	    // Go type: time
	    sentAt?: any;
	    sourceUrl: string;
	    text: string;
	    readError?: string;

	    static createFrom(source: any = {}) {
	        return new Message(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.messageId = source["messageId"];
	        this.subject = source["subject"];
	        this.sender = source["sender"];
	        this.receivedAt = this.convertValues(source["receivedAt"], null);
	        this.sentAt = this.convertValues(source["sentAt"], null);
	        this.sourceUrl = source["sourceUrl"];
	        this.text = source["text"];
	        this.readError = source["readError"];
	    }

		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}

}

export namespace main {

	export class AISyncSetup {
	    email: email.Account;
	    agent: ai_sync.AgentConfiguration;

	    static createFrom(source: any = {}) {
	        return new AISyncSetup(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.email = this.convertValues(source["email"], email.Account);
	        this.agent = this.convertValues(source["agent"], ai_sync.AgentConfiguration);
	    }

		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}

}
