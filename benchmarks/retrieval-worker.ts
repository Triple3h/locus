import { parentPort } from "node:worker_threads";
import { retrieve, type Job } from "./retrieval.js";

parentPort!.on("message", (job: Job) => parentPort!.postMessage(retrieve(job)));
